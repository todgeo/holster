import { escapeHtml } from '@util/html'
import { formatTooltip } from '@popup/components/Percentage/chart'

rstest.mock('@popup/locale', () => ({ t: () => 'Summary' }))
rstest.mock('@popup/components/stat/common', () => ({ calJumpUrl: () => '' }))
rstest.mock('@pages/util/qrcode', () => ({ generateQrCanvas: () => undefined }))

test('website markup renders as literal text in the actual popup tooltip', () => {
    for (const title of ['<img src=x onerror=alert(1)>', '<svg><a href="https://evil.test">Click</a></svg>', '&lt;img src=x&gt;', 'News & Markets']) {
        const html = formatTooltip({ query: { dimension: 'time', duration: 'today' }, dateLength: 1 } as any, {
            name: title, value: 3, data: { row: { siteKey: { host: 'example.test', type: 'normal' } } },
        } as any)
        const element = document.createElement('div')
        element.innerHTML = html
        expect(element.querySelector('img,svg,a')).toBeNull()
        expect(element.textContent).toContain(title)
        expect(element.querySelectorAll('br')).toHaveLength(1)
        expect(element.textContent).toContain('3')
    }
})

test('HTML encoder preserves ordinary text and encodes all markup delimiters', () => {
    const input = `A & B <tag> "quoted" 'single'`
    const element = document.createElement('div')
    element.innerHTML = escapeHtml(input)
    expect(element.textContent).toBe(input)
    expect(element.children).toHaveLength(0)
})
