import type { ParsedGif } from 'gifuct-js'
import {
  GIF_COMPRESSION_PROFILES,
  GIF_WORKING_MEMORY_BYTES,
  ImageProcessingError,
  MAX_ANIMATED_IMAGE_PIXELS,
  MAX_GIF_FRAMES,
  MAX_GIF_OUTPUT_PIXELS,
  MAX_IMAGE_FRAME_PIXELS,
} from './image-upload-policy'

export interface GifCompressionOptions {
  maxBytes: number
  deadline: number
  maxFrames?: number
  signal?: AbortSignal
}

type GifFrame = Extract<ParsedGif['frames'][number], { image: unknown }>
type CompressionProfile = typeof GIF_COMPRESSION_PROFILES[number]

interface PendingFrame {
  rgba: Uint8Array
  delay: number
}

interface EncodingResult {
  output?: Uint8Array
  estimatedBytes?: number
}

interface GifAttemptParams {
  width: number
  height: number
  repeat: number
  transparent: boolean
  delays: number[]
  profile: CompressionProfile
  options: GifCompressionOptions
  estimate: boolean
}

let processingQueue = Promise.resolve()

function checkBudget(options: GifCompressionOptions) {
  options.signal?.throwIfAborted()
  if (Date.now() >= options.deadline) {
    throw new ImageProcessingError('动图自动压缩超时，请先手动压缩或缩小图片')
  }
}

function frameDelay(frame: GifFrame): number {
  // 浏览器通常将 0～1 厘秒的帧延时按 100ms 播放，不能使用解码库的默认延时替代所有短帧。
  return (frame.gce?.delay ?? 0) <= 1 ? 100 : frame.gce.delay * 10
}

function repeatCount(gif: ParsedGif): number {
  for (const frame of gif.frames) {
    if ('application' in frame && ['NETSCAPE2.0', 'ANIMEXTS1.0'].includes(frame.application.id)) {
      const blocks = frame.application.blocks
      if (blocks[0] === 1 && blocks.length >= 3) {
        return blocks[1] | (blocks[2] << 8)
      }
    }
  }
  return -1
}

function webpRepeatCount(loop: number | undefined): number {
  // Sharp 的 loop 含首次播放：0 表示无限循环，1 表示只播 1 次，N 表示共播 N 次。
  if (loop === undefined || loop <= 0) {
    return 0
  }
  if (loop === 1) {
    return -1
  }
  return loop - 1
}

function computeOutputDimensions(width: number, height: number, profile: CompressionProfile) {
  const scale = Math.min(1, profile.width / width, Math.sqrt(MAX_GIF_OUTPUT_PIXELS / (width * height)))
  return {
    scale,
    outputWidth: Math.max(1, Math.floor(width * scale)),
    outputHeight: Math.max(1, Math.floor(height * scale)),
  }
}

function samePixels(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false
  }
  const first = new Uint32Array(a.buffer, a.byteOffset, a.length / 4)
  const second = new Uint32Array(b.buffer, b.byteOffset, b.length / 4)
  for (let pixel = 0; pixel < first.length; pixel++) {
    if (first[pixel] !== second[pixel]) {
      return false
    }
  }
  return true
}

/** 创建单档位 GIF 帧流编码控制器，统一处理采样、调色板量化、300 帧上限和体积预估。 */
async function createGifAttemptEncoder(params: GifAttemptParams) {
  const gifenc = await import('gifenc')
  // Vite 选择 ESM 入口，Node 选择 CommonJS 入口，两者的默认导出结构不同。
  const { GIFEncoder, quantize, applyPalette } = typeof gifenc.GIFEncoder === 'function' ? gifenc : gifenc.default
  const { repeat, transparent, delays, profile, options, estimate } = params
  const { outputWidth, outputHeight } = computeOutputDimensions(params.width, params.height, profile)

  const maxFrames = options.maxFrames ?? MAX_GIF_FRAMES
  const totalDuration = delays.reduce((total, delay) => total + delay, 0)
  // 预留 2 帧余量（首两帧与尾帧），确保超长动图降帧后严格落在微信公众号帧数上限内。
  const effectiveFps = totalDuration > 0 && maxFrames > 2
    ? Math.min(profile.fps, (maxFrames - 2) * 1000 / totalDuration)
    : profile.fps

  const encoder = GIFEncoder()
  let pending: PendingFrame | undefined
  let hasDistinctFrame = false
  let time = 0
  let nextSampleAt = 0
  let writtenFrames = 0
  let estimatedBytes: number | undefined
  let plannedFrames = 0
  let plannedTime = 0
  let plannedSampleAt = 0
  for (let index = 0; index < delays.length; index++) {
    if (index < 2 || plannedTime >= plannedSampleAt || index === delays.length - 1) {
      plannedFrames++
      plannedSampleAt = (Math.floor(plannedTime * effectiveFps / 1000) + 1) * 1000 / effectiveFps
    }
    plannedTime += delays[index]
  }
  plannedFrames = Math.min(plannedFrames, maxFrames)

  const writePending = (): boolean => {
    if (!pending) {
      return true
    }
    checkBudget(options)
    const { rgba } = pending
    const maxColors = profile.colors - (transparent ? 1 : 0)
    let palette: number[][] = []
    let index: Uint8Array = new Uint8Array(rgba.length / 4)
    const colors = new Map<number, number>()
    let exactPalette = true
    for (let pixel = 0; pixel < index.length; pixel++) {
      const offset = pixel * 4
      if (rgba[offset + 3] < 128) {
        continue
      }
      const key = rgba[offset] | (rgba[offset + 1] << 8) | (rgba[offset + 2] << 16)
      let colorIndex = colors.get(key)
      if (colorIndex === undefined) {
        if (palette.length === maxColors) {
          exactPalette = false
          break
        }
        colorIndex = palette.length
        colors.set(key, colorIndex)
        palette.push([rgba[offset], rgba[offset + 1], rgba[offset + 2]])
      }
      index[pixel] = colorIndex
    }
    if (!exactPalette) {
      const samples: number[] = []
      let visiblePixels = 0
      for (let offset = 3; offset < rgba.length; offset += 4) {
        if (rgba[offset] >= 128) {
          visiblePixels++
        }
      }
      const step = Math.max(1, Math.ceil(visiblePixels / 4096))
      let visibleIndex = 0
      for (let offset = 0; offset < rgba.length; offset += 4) {
        if (rgba[offset + 3] >= 128 && visibleIndex++ % step === 0) {
          samples.push(rgba[offset], rgba[offset + 1], rgba[offset + 2], 255)
        }
      }
      palette = samples.length
        ? quantize(new Uint8Array(samples), maxColors, { format: 'rgb565' })
        : [[0, 0, 0]]
      index = applyPalette(rgba, palette, 'rgb565')
    }
    if (!palette.length) {
      palette.push([0, 0, 0])
    }
    if (transparent) {
      palette.unshift([0, 0, 0])
      for (let pixel = 0; pixel < index.length; pixel++) {
        index[pixel] = rgba[pixel * 4 + 3] < 128 ? 0 : index[pixel] + 1
      }
    }
    let delay = pending.delay
    do {
      // GIF 的单帧延时为 16 位厘秒，合并长停顿时必须分段，避免溢出导致播放加速。
      const duration = delay > 655350 && delay % 655350 === 10
        ? 655340
        : Math.min(delay, 655350)
      encoder.writeFrame(index, outputWidth, outputHeight, {
        palette,
        delay: duration,
        repeat,
        transparent,
        transparentIndex: 0,
        dispose: transparent ? 2 : 1,
      })
      writtenFrames++
      if (encoder.bytesView().length + 1 > options.maxBytes) {
        return false
      }
      delay -= duration
    } while (delay > 0)
    if (estimate && writtenFrames >= 12 && time > 0 && plannedFrames > writtenFrames * 2) {
      const projectedFrames = Math.max(writtenFrames, plannedFrames * time / plannedTime)
      const projectedBytes = encoder.bytesView().length * plannedFrames / projectedFrames * 1.1
      if (projectedBytes > options.maxBytes * 1.05) {
        estimatedBytes = projectedBytes
        return false
      }
    }
    return true
  }

  const budgetReached = () => writtenFrames + (pending ? 1 : 0) >= maxFrames

  return {
    outputWidth,
    outputHeight,
    shouldSample(frameIndex: number): boolean {
      if (budgetReached()) {
        return false
      }
      return !hasDistinctFrame || time >= nextSampleAt || frameIndex === delays.length - 1
    },
    canSkipRange(start: number, count: number): boolean {
      if (!hasDistinctFrame) {
        return false
      }
      if (budgetReached()) {
        return true
      }
      let cursor = time
      for (let offset = 0; offset < count; offset++) {
        const frameIndex = start + offset
        if (cursor >= nextSampleAt || frameIndex === delays.length - 1) {
          return false
        }
        cursor += delays[frameIndex]
      }
      return true
    },
    skipFrame(delay: number) {
      if (pending) {
        pending.delay += delay
      }
      time += delay
    },
    pushFrame(rgba: Uint8Array, delay: number): boolean {
      if (pending && samePixels(pending.rgba, rgba)) {
        pending.delay += delay
      }
      else if (budgetReached()) {
        if (pending) {
          pending.delay += delay
        }
      }
      else {
        hasDistinctFrame ||= pending !== undefined
        if (!writePending()) {
          return false
        }
        pending = { rgba, delay }
      }
      nextSampleAt = (Math.floor(time * effectiveFps / 1000) + 1) * 1000 / effectiveFps
      time += delay
      return true
    },
    getEstimatedResult(): EncodingResult {
      return { estimatedBytes }
    },
    finish(): EncodingResult {
      if (!writePending()) {
        return { estimatedBytes }
      }
      checkBudget(options)
      encoder.finish()
      return { output: encoder.bytes() }
    },
  }
}

async function encodeAttempt(gif: ParsedGif, frames: GifFrame[], profile: CompressionProfile, options: GifCompressionOptions, estimate: boolean): Promise<EncodingResult> {
  const [{ decompressFrame }, { default: sharp }] = await Promise.all([
    import('gifuct-js'),
    import('sharp'),
  ])
  checkBudget(options)
  const { width, height, backgroundColorIndex } = gif.lsd
  const transparent = frames.some(frame => frame.gce?.extras.transparentColorGiven)
  const background = gif.gct?.[backgroundColorIndex] ?? [0, 0, 0]
  const canvas = new Uint8Array(width * height * 4)
  const fillRegion = (region: { left: number, top: number, width: number, height: number }, clear: boolean) => {
    const { left, top, width: frameWidth, height: frameHeight } = region
    for (let y = top; y < top + frameHeight; y++) {
      for (let x = left; x < left + frameWidth; x++) {
        const offset = (y * width + x) * 4
        canvas[offset] = clear ? 0 : background[0]
        canvas[offset + 1] = clear ? 0 : background[1]
        canvas[offset + 2] = clear ? 0 : background[2]
        canvas[offset + 3] = clear ? 0 : 255
      }
    }
  }
  if (!frames[0].gce?.extras.transparentColorGiven) {
    fillRegion({ left: 0, top: 0, width, height }, false)
  }

  const delays = frames.map(frameDelay)
  const stream = await createGifAttemptEncoder({
    width,
    height,
    repeat: repeatCount(gif),
    transparent,
    delays,
    profile,
    options,
    estimate,
  })
  let lastYieldAt = Date.now()

  for (let frameIndex = 0; frameIndex < frames.length; frameIndex++) {
    checkBudget(options)
    const frame = frames[frameIndex]
    const { left, top, width: frameWidth, height: frameHeight } = frame.image.descriptor
    const disposal = frame.gce?.extras.disposal ?? 0
    let previous: Uint8Array | undefined
    if (disposal === 3) {
      previous = new Uint8Array(frameWidth * frameHeight * 4)
      for (let y = 0; y < frameHeight; y++) {
        const start = ((top + y) * width + left) * 4
        previous.set(canvas.subarray(start, start + frameWidth * 4), y * frameWidth * 4)
      }
    }
    const decoded = decompressFrame(frame, gif.gct, false)
    checkBudget(options)
    for (let y = 0; y < frameHeight; y++) {
      for (let x = 0; x < frameWidth; x++) {
        const colorIndex = decoded.pixels[y * frameWidth + x]
        if (colorIndex === decoded.transparentIndex) {
          continue
        }
        const color = decoded.colorTable?.[colorIndex]
        if (!color) {
          throw new ImageProcessingError('动图颜色数据损坏，无法自动压缩')
        }
        const offset = ((top + y) * width + left + x) * 4
        canvas[offset] = color[0]
        canvas[offset + 1] = color[1]
        canvas[offset + 2] = color[2]
        canvas[offset + 3] = 255
      }
    }

    const delay = delays[frameIndex]
    if (stream.shouldSample(frameIndex)) {
      let rgba: Uint8Array
      if (stream.outputWidth === width && stream.outputHeight === height) {
        rgba = canvas.slice()
      }
      else {
        const output = await sharp(canvas, { raw: { width, height, channels: 4 } })
          .resize(stream.outputWidth, stream.outputHeight, { fit: 'fill' })
          .raw()
          .timeout({ seconds: Math.max(1, Math.ceil((options.deadline - Date.now()) / 1000)) })
          .toBuffer()
        // gifenc 按整个 ArrayBuffer 读取像素，不能传入共享内存池中的 Buffer 切片。
        rgba = new Uint8Array(output)
      }
      if (!stream.pushFrame(rgba, delay)) {
        return stream.getEstimatedResult()
      }
    }
    else {
      stream.skipFrame(delay)
    }

    if (previous) {
      for (let y = 0; y < frameHeight; y++) {
        canvas.set(previous.subarray(y * frameWidth * 4, (y + 1) * frameWidth * 4), ((top + y) * width + left) * 4)
      }
    }
    else if (disposal === 2) {
      fillRegion(frame.image.descriptor, frame.gce?.extras.transparentColorGiven ?? false)
    }
    if (Date.now() - lastYieldAt >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0))
      lastYieldAt = Date.now()
    }
  }
  return stream.finish()
}

async function encodeWebpAttempt(
  bytes: Uint8Array,
  meta: { width: number, height: number, pages: number, repeat: number, transparent: boolean, delays: number[] },
  profile: CompressionProfile,
  options: GifCompressionOptions,
  estimate: boolean,
): Promise<EncodingResult> {
  const { default: sharp } = await import('sharp')
  checkBudget(options)
  const { width, height, pages, repeat, transparent, delays } = meta
  const stream = await createGifAttemptEncoder({
    width,
    height,
    repeat,
    transparent,
    delays,
    profile,
    options,
    estimate,
  })

  // 限制单批解码的输入像素、输出 RGBA 缓冲与拼合高度，避免内存溢出或触发 libvips 尺寸上限。
  const maxInputPages = Math.floor(60_000_000 / (width * height))
  const maxOutputPages = Math.floor((96 * 1024 * 1024) / (stream.outputWidth * stream.outputHeight * 4))
  const maxHeightPages = Math.floor(65_500 / Math.max(height, stream.outputHeight))
  const chunkSize = Math.max(1, Math.min(pages, maxInputPages, maxOutputPages, maxHeightPages))
  const frameBytes = stream.outputWidth * stream.outputHeight * 4
  let lastYieldAt = Date.now()

  for (let start = 0; start < pages; start += chunkSize) {
    checkBudget(options)
    const count = Math.min(chunkSize, pages - start)
    if (stream.canSkipRange(start, count)) {
      for (let offset = 0; offset < count; offset++) {
        stream.skipFrame(delays[start + offset])
      }
      continue
    }

    const { data } = await sharp(bytes, {
      page: start,
      pages: count,
      limitInputPixels: MAX_ANIMATED_IMAGE_PIXELS,
    })
      .resize(stream.outputWidth, stream.outputHeight, { fit: 'fill' })
      .ensureAlpha()
      .raw()
      .timeout({ seconds: Math.max(1, Math.ceil((options.deadline - Date.now()) / 1000)) })
      .toBuffer({ resolveWithObject: true })

    for (let offset = 0; offset < count; offset++) {
      checkBudget(options)
      const frameIndex = start + offset
      const delay = delays[frameIndex]
      if (stream.shouldSample(frameIndex)) {
        // gifenc 按整个 ArrayBuffer 读取像素，必须复制成独立 Uint8Array。
        const rgba = new Uint8Array(data.subarray(offset * frameBytes, (offset + 1) * frameBytes))
        if (!stream.pushFrame(rgba, delay)) {
          return stream.getEstimatedResult()
        }
      }
      else {
        stream.skipFrame(delay)
      }
      if (Date.now() - lastYieldAt >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0))
        lastYieldAt = Date.now()
      }
    }
  }

  return stream.finish()
}

async function runCompressionProfiles(
  width: number,
  height: number,
  options: GifCompressionOptions,
  attemptFn: (profile: CompressionProfile, estimate: boolean) => Promise<EncodingResult>,
): Promise<Uint8Array> {
  let profileIndex = 0
  let firstEstimatedProfile: number | undefined
  let estimate = true
  while (profileIndex < GIF_COMPRESSION_PROFILES.length) {
    const profile = GIF_COMPRESSION_PROFILES[profileIndex]
    const result = await attemptFn(profile, estimate && profileIndex < GIF_COMPRESSION_PROFILES.length - 1)
    if (result.output) {
      return result.output
    }
    if (result.estimatedBytes) {
      firstEstimatedProfile ??= profileIndex
      const { scale } = computeOutputDimensions(width, height, profile)
      const relativeCost = (candidate: CompressionProfile) => {
        const { scale: candidateScale } = computeOutputDimensions(width, height, candidate)
        return (candidateScale / scale) ** 2 * candidate.fps / profile.fps
          * Math.log2(candidate.colors) / Math.log2(profile.colors)
      }
      let next = profileIndex + 1
      while (next < GIF_COMPRESSION_PROFILES.length - 1
        && result.estimatedBytes * relativeCost(GIF_COMPRESSION_PROFILES[next]) > options.maxBytes * 0.9) {
        next++
      }
      profileIndex = next
    }
    else if (firstEstimatedProfile !== undefined) {
      // 预估只用于提速，最后一档失败时仍完整尝试被跳过的档位，避免误估导致拒绝有效图片。
      profileIndex = firstEstimatedProfile
      firstEstimatedProfile = undefined
      estimate = false
    }
    else {
      profileIndex++
    }
  }
  throw new ImageProcessingError('动图经过自动降帧和缩图后仍超过上传大小限制')
}

async function compress(bytes: Uint8Array, options: GifCompressionOptions): Promise<Uint8Array> {
  checkBudget(options)
  const { parseGIF } = await import('gifuct-js')
  const gif = parseGIF(new Uint8Array(bytes).buffer)
  const { width, height } = gif.lsd
  const frames = gif.frames.filter((frame): frame is GifFrame => 'image' in frame)
  if (gif.header.signature !== 'GIF' || !width || !height || !frames.length) {
    throw new ImageProcessingError('动图数据不完整，无法自动压缩')
  }
  if (width * height > MAX_IMAGE_FRAME_PIXELS) {
    throw new ImageProcessingError('图片单帧分辨率过大（超过 4000 万像素），请先缩小图片尺寸')
  }
  let frameMemory = 0
  for (const frame of frames) {
    const descriptor = frame.image.descriptor
    if (!descriptor.width || !descriptor.height || descriptor.left + descriptor.width > width || descriptor.top + descriptor.height > height
      || frame.image.data.minCodeSize < 2 || frame.image.data.minCodeSize > 8 || !frame.image.data.blocks.length) {
      throw new ImageProcessingError('动图帧数据损坏，无法自动压缩')
    }
    // 解码库使用普通数字数组，交错帧另有一份副本；恢复上一画面也需要保存帧区域。
    const bytesPerPixel = (descriptor.lct.interlaced ? 16 : 8) + (frame.gce?.extras.disposal === 3 ? 4 : 0)
    frameMemory = Math.max(frameMemory, descriptor.width * descriptor.height * bytesPerPixel)
  }
  const estimatedMemory = bytes.byteLength * 3 + width * height * 4 + frameMemory + MAX_GIF_OUTPUT_PIXELS * 16 + options.maxBytes * 3
  if (estimatedMemory > GIF_WORKING_MEMORY_BYTES) {
    throw new ImageProcessingError('动图单帧解码内存超过处理预算，无法自动压缩')
  }
  return runCompressionProfiles(width, height, options, (profile, estimate) =>
    encodeAttempt(gif, frames, profile, options, estimate))
}

async function compressWebp(bytes: Uint8Array, options: GifCompressionOptions): Promise<Uint8Array> {
  checkBudget(options)
  const { default: sharp } = await import('sharp')
  const metadata = await sharp(bytes, { limitInputPixels: MAX_ANIMATED_IMAGE_PIXELS }).metadata()
  const width = metadata.width
  const height = metadata.pageHeight ?? metadata.height
  const pages = metadata.pages ?? 1
  if (metadata.format !== 'webp' || !width || !height || pages <= 1) {
    throw new ImageProcessingError('动图数据不完整，无法自动压缩')
  }
  if (width * height > MAX_IMAGE_FRAME_PIXELS) {
    throw new ImageProcessingError('图片单帧分辨率过大（超过 4000 万像素），请先缩小图片尺寸')
  }
  const estimatedMemory = bytes.byteLength * 2 + width * height * 4 + MAX_GIF_OUTPUT_PIXELS * 16 + options.maxBytes * 3
  if (estimatedMemory > GIF_WORKING_MEMORY_BYTES) {
    throw new ImageProcessingError('动图单帧解码内存超过处理预算，无法自动压缩')
  }
  const delays = Array.from({ length: pages }, (_, index) => {
    const delay = metadata.delay?.[index]
    return delay && delay > 0 ? delay : 100
  })
  const repeat = webpRepeatCount(metadata.loop)
  const transparent = Boolean(metadata.hasAlpha)
  return runCompressionProfiles(width, height, options, (profile, estimate) =>
    encodeWebpAttempt(bytes, { width, height, pages, repeat, transparent, delays }, profile, options, estimate))
}

export function compressGif(bytes: Uint8Array, options: GifCompressionOptions): Promise<Uint8Array> {
  const job = processingQueue.then(() => compress(bytes, options))
  processingQueue = job.then(() => {}, () => {})
  return job
}

export function compressAnimatedWebp(bytes: Uint8Array, options: GifCompressionOptions): Promise<Uint8Array> {
  const job = processingQueue.then(() => compressWebp(bytes, options))
  processingQueue = job.then(() => {}, () => {})
  return job
}
