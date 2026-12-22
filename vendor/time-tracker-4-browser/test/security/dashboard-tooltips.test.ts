import Timeline from '@app/components/Dashboard/components/Timeline/Chart/Wrapper'
import Pie from '@app/components/Dashboard/components/TopKVisit/PieChart/Wrapper'
import Bar from '@app/components/Dashboard/components/TopKVisit/BarChart/Wrapper'
import HalfBar from '@app/components/Dashboard/components/TopKVisit/HalfBarChart/Wrapper'
import Habit from '@app/components/Habit/Site/TopK/Wrapper'

rstest.mock('@hooks', () => ({ EchartsWrapper: class {
    getDomWidth() { return 640 }
    getDom() { return document.createElement('div') }
} }))
rstest.mock('@app/locale', () => ({ t: () => 'Summary' }))

function expectLiteral(html: string, name: string) {
    const element = document.createElement('div')
    element.innerHTML = html
    expect(element.querySelector('img,svg,a')).toBeNull()
    expect(element.textContent).toContain(name)
}

test('timeline tooltip escapes site aliases and category names without changing legends', async () => {
    for (const merge of ['host', 'cate']) {
        const name = '<img src=x onerror=alert(1)> & news'
        const wrapper: any = new (Timeline as any)()
        const option = await wrapper.generateOption({
            dates: ['20260929'], merge,
            activities: [{ start: Date.now(), duration: 1000, seriesKey: 'example.test', seriesName: name }],
        })
        const html = option.tooltip.formatter({ seriesName: 'example.test', value: [0, 0, 1000, 1000], color: '#000' })
        expectLiteral(html, name)
        expect(option.legend.formatter('example.test')).toContain(name)
    }
})

test('all site-visit chart tooltips render hostile titles as text', async () => {
    const name = '<svg onload=alert(1)>Site</svg>'
    for (const Chart of [Pie, Bar, HalfBar]) {
        const wrapper: any = new (Chart as any)()
        const option = await wrapper.generateOption([{ host: 'example.test', alias: name, value: 3 }])
        expectLiteral(option.tooltip.formatter({ color: '#000', data: { host: 'example.test', alias: name, value: 3 } }), name)
    }
})

test('habit tooltip encodes the site label while retaining duration markup', async () => {
    const name = '<a href="https://evil.test">News</a>'
    const wrapper: any = new (Habit as any)()
    const row = { siteKey: { host: 'example.test', type: 'normal' }, alias: name, date: '20260929', focus: 1000, time: 1 }
    const option = await wrapper.generateOption({ rows: [row], timeFormat: 'default' })
    expectLiteral(option.tooltip.formatter({ data: { row } }), name)
})
