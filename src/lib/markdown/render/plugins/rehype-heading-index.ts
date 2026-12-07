import type { Element, Root } from 'hast'
import type { Plugin } from 'unified'
import { SKIP, visit } from 'unist-util-visit'

function hasClassName(node: Element, target: string): boolean {
  const className: unknown = node.properties?.className
  if (Array.isArray(className)) {
    return className.some(item => String(item) === target)
  }
  if (typeof className === 'string') {
    return className.split(/\s+/).includes(target)
  }
  return false
}

const rehypeHeadingIndex: Plugin<[], Root> = () => {
  return (tree) => {
    let sectionIndex = 0

    visit(tree, 'element', (node: Element) => {
      // 跳过脚注区域，避免把脚注区标题计入正文二级章节编号
      if (node.tagName === 'section' && hasClassName(node, 'footnotes')) {
        return SKIP
      }

      if (node.tagName !== 'h2') {
        return
      }

      sectionIndex += 1
      const formattedIndex = String(sectionIndex).padStart(2, '0')
      const originalChildren = node.children ?? []

      node.children = [
        {
          type: 'element',
          tagName: 'span',
          properties: {
            className: ['bm-heading-index'],
            ariaHidden: 'true',
          },
          children: [{ type: 'text', value: formattedIndex }],
        },
        {
          type: 'element',
          tagName: 'span',
          properties: {
            className: ['bm-heading-text'],
          },
          children: originalChildren,
        },
      ]
    })
  }
}

export default rehypeHeadingIndex
