import type { Root, Element, ElementContent, RootContent } from 'hast'
import { convertElement } from 'hast-util-is-element'

import { spliceChildren } from '@hankei6km/unist-util-splice-children'
import * as folders from '@hankei6km/unist-util-splice-children/utils/folders'
import type { BaseRequester } from '../utils/requester.ts'
import type { BaseFiles } from '../utils/files.ts'
import type { BasePathResolvers } from '../utils/path-resolvers.ts'

const isFigure = convertElement('figure')
const isImg = convertElement('img')

const isImage = convertElement((node): node is Element & { tagName: 'figure', children: [Element & { tagName: 'img' }] } => {
    if (isFigure(node)) {
        if (node.children.length >= 1 && isImg(node.children[0])) {
            return true
        }
    }
    return false
})

const isDetails = convertElement('details')
const isSummery = convertElement('summary')
const isDiv = convertElement('div')
const isCallout = convertElement((node): node is Element & { tagName: 'div' } => {
    //if (isDiv(node) && typeof node.properties?.style === 'string' && node.properties.style.toString().includes('background-color:')) {
    if (isDiv(node)) {
        if (node.properties?.style?.toString().includes('background-color:')) {
            return true
        }
    }
    return false
})

type LocalImageListItem = {
    url: string
    path: string
}

export type LocalsImageOptions = {
    images: string
    slug: string
    pathResolvers: BasePathResolvers
    files: BaseFiles
    requester: BaseRequester
}

export type LocalImageResult = {
    written: string[]
    existing: string[]
    removed: string[]
}

export class LocalImage {
    protected options: LocalsImageOptions
    protected imageList: LocalImageListItem[] = []
    private imageIndex: number = 1
    constructor(options: LocalsImageOptions) {
        this.options = options
    }

    localImage(tree: Root | Element): void {
        const options = this.options
        const abbrev = 8
        return spliceChildren(tree, {
            ...folders.getCallbacks({
                folders: [{
                    label: 'image' as const,
                    check: (node, index, _children, value) => isImage(node) ? [node] : [],
                    fold: false
                }, {
                    // トグル（details要素）、この中も個別にパラグラフの正規化を行う
                    label: 'details' as const,
                    check: (node) => isDetails(node) ? [node] : [],
                    fold: false
                }, {
                    // コールアウト（背景色付きのdiv要素）、この中も個別にパラグラフの正規化を行う
                    // 現状では、div の中でもコールアウトだけを対象にしているが、
                    // 他のブロックタイプも将来的には対象にする可能性がある。
                    label: 'callout' as const,
                    check: (node) => isCallout(node) ? [node] : [],
                    fold: false
                }, {
                    label: 'others' as const,
                    check: (node, index, _children, value) => !isImage(node, index, value) && !isDetails(node) && !isCallout(node)
                        ? [node as ElementContent] : [],
                    fold: true
                }],
            }),
            mapper: (item) => {
                if (folders.select(item, 'image')) {
                    const url = item.contents[0].children[0].properties.src as string
                    const ext = options.files.fileExt(url)
                    const filenameDigest = options.files.fileNameDigest(url, abbrev)

                    this.imageList.push({
                        url,
                        path: options.files.imageFilePath(options.pathResolvers.pageImageFileName(options.images, options.slug, this.imageIndex, filenameDigest, ext))
                    })
                    const imagePath = options.files.imageSrcPath(options.pathResolvers.pageImageSrc(url, options.images, options.slug, this.imageIndex, filenameDigest, ext))
                    item.contents[0].children[0].properties.src = imagePath
                    this.imageIndex++
                } else if (folders.select(item, 'details') || folders.select(item, 'callout')) {
                    for (const c of item.contents) {
                        // summmry やアイコンの div などもまとめて処理している。
                        // 現状、問題ないように見えるが対応が必要になるかもしれない。
                        this.localImage(c)
                    }
                    return [item]
                }
                return [item]
            }
        })
    }
    async syncImageFiles(): Promise<LocalImageResult> {
        const written: string[] = []
        const existing: string[] = []
        const removed: string[] = []
        const options = this.options
        const imagesDir = options.pathResolvers.pageImageDirName(options.images, options.slug)
        const currentImageList = await options.files.imageFileList(imagesDir)
        // ローカルへのダウンロード
        await options.files.setupDir(imagesDir)
        for await (const item of this.imageList) { // ソートされてないので比較は毎回全件の include で行う
            if (!(currentImageList.includes(item.path))) {
                await options.files.write(item.path, options.requester.media(item.url))
                written.push(options.files.relativePath(item.path))
            } else {
                existing.push(options.files.relativePath(item.path))
            }
        }
        // ローカルで利用されない画像の削除
        for await (const filePath of currentImageList) {
            if (!(this.imageList.map(item => item.path).includes(filePath))) {
                await options.files.removeFilePath(filePath)
                removed.push(options.files.relativePath(filePath))
            }
        }
        return { written, existing, removed }
    }

}
