/** Trimmed copies of DRAMeXchange's public homepage board markup (live and archived layouts). */

function board(title: string, update: string, header: string, rows: string[][]): string {
  return `<table width="100%"><tbody><tr><td class="title_left"><a href="/Price/x"><font>${title}</font></a></td>
<td class="title_right"><span class="tab_time">Last Update: ${update} <a><span class="tab_notice">&lt;Price Notice&gt;</span></a></span></td></tr></tbody></table>
<table width="100%"><tbody><tr><td class="tab_title">Item</td><td class="tab_title">${header} High</td><td class="tab_title">${header} Low</td>
<td class="tab_title">Session High</td><td class="tab_title">Session Low</td><td class="tab_title">Session Average</td><td class="tab_title">Session Change</td><td class="tab_title">History</td></tr>
${rows.map(([name, ...cells]) => `<tr><td class="tab_tr_gray2"><a href="/Price/x"><img src="/chip.gif"> ${name} </a></td>${cells.slice(0, 5).map(cell => `<td class="tab_tr_gray">${cell}</td>`).join('')}
<td class="tab_tr_font9"><img src="/up.gif"><br> ${cells[5]} </td><td class="tab_tr_gray"><img onclick="OpenChart('x')"></td></tr>`).join('\n')}
</tbody></table>`
}

export const liveBoardHtml = `<html><head><script>var x = '<table>';</script></head><body>
${board('DRAM Spot Price', 'Dec.1 2026    18:10 (GMT+8)', 'Daily', [
  ['DDR5 16Gb (2Gx8) 4800/5600', '71.00', '43.50', '71.00', '43.50', '59.433', '-0.95 %'],
  ['DDR5 16Gb (2Gx8) eTT', '32.00', '30.60', '32.00', '30.60', '30.950', '0.00 %'],
  ['DDR4 8Gb (1Gx8) 3200', '73.00', '24.00', '73.00', '24.00', '42.064', '-0.86 %'],
])}
${board('Module Spot Price', 'Nov.23 2026    14:40 (GMT+8)', 'Weekly', [
  ['DDR5 UDIMM 16GB 4800/5600', '283.00', '228.00', '283.00', '228.00', '244.333', '0.00 %'],
])}
${board('Flash Spot Price', 'Nov.23 2026    14:40 (GMT+8)', 'Daily', [
  ['SLC 1Gb 128MBx8', '3.65', '2.90', '3.65', '2.90', '3.318', '-0.15 %'],
  ['MLC 64Gb 8GBx8', '56.00', '42.00', '56.00', '42.00', '44.713', '0.30 %'],
])}
${board('Wafer Spot Price', 'Nov.23 2026    14:40 (GMT+8)', 'Weekly', [
  ['512Gb TLC', '19.00', '11.80', '19.00', '11.80', '13.786', '-3.18 %'],
])}
<table><tbody><tr><td class="title_left"><font>LPDDR Spot Price</font></td><td><span class="tab_time">Last Update: Nov.23 2026 14:40 (GMT+8)</span></td></tr></tbody></table>
<table><tbody id="tb_LPDDRSpotPrice"><tr><td class="tab_tr_gray2"><a>LPDDR 4 16Gb</a></td><td class="tab_tr_gray2"><a>LPDDR 4 8Gb</a></td></tr></tbody></table>
${board('Memory Card Price', 'Nov.23 2026    14:40 (GMT+8)', 'Daily', [
  ['MicroSD 128GB', '9.50', '9.50', '9.50', '9.50', '9.500', '0.00 %'],
])}
</body></html>`

export const archivedBoardHtml = `<html><body>
${board('DRAM Spot Price', 'Jun.1 2021 18:10 (GMT+8)', 'Daily', [
  ['DDR4 8G (1G*8) 2400 Mbps', '4.75', '4.15', '4.75', '4.20', '4.475', '0.56 %'],
  ['DDR3 4Gb 512Mx8 eTT', '2.05', '1.78', '2.03', '1.78', '1.940', '0.00 %'],
])}
${board('mCOB Spot Price', 'May.24 2021 14:40 (GMT+8)', 'Biweekly', [
  ['mCOB USB 2.0 32G', '2.85', '2.27', '2.85', '2.27', '2.600', '-3.63 %'],
])}
</body></html>`

export const archiveIndexJson = JSON.stringify([
  ['timestamp', 'original'],
  ['20210601101010', 'http://www.dramexchange.com:80/'],
  ['20250101101202', 'https://www.dramexchange.com/'],
  ['20251201000000', 'https://www.dramexchange.com/'],
  ['bad', 'https://www.dramexchange.com/'],
  ['20220101000000', 'https://example.com/'],
])

export const longRunCsv = `entity,code,year,memory,flash,ddrives,ssd
World,OWID_WRL,1957,3785841300000000,,,
World,OWID_WRL,2003,107141.97,269228.5,1054.8236,
World,OWID_WRL,2023,1088.4346,,10.617382,25.906414
`

/**
 * A deterministic page payload: today's fixture board, twelve years of monthly
 * category baskets with a 2025–26 DRAM spike, and an annual long-run series.
 */
export async function memoryPayloadFixture({ running = false } = {}) {
  const { parseDramExchangeBoards, parseLongRunCsv } = await import('../../electron/shared/memory.js')
  const quotes = parseDramExchangeBoards(liveBoardHtml)
  const ddr5 = quotes.find(quote => quote.name.startsWith('DDR5 16Gb (2Gx8) 4800'))!
  const bases = { dram: 4, module: 3.2, gddr: 6, flash: 0.35, wafer: 0.09, card: 0.12, usb: 0.2, emmc: 0.4 } as const
  const history = []
  for (let month = 0; month < 153; month++) {
    const date = new Date(Date.UTC(2014, 2 + month, 1)).toISOString().slice(0, 10)
    const years = month / 12
    const cycle = 1 + 0.35 * Math.sin(2 * Math.PI * years / 3.5)
    const spike = month > 135 ? Math.exp((month - 135) / 6) : 1
    const categories: Record<string, number> = {}
    for (const [id, base] of Object.entries(bases)) {
      if ((id === 'usb' || id === 'emmc') && month > 110) continue
      if (id === 'gddr' && month < 70) continue
      const dram = id === 'dram' || id === 'module' || id === 'gddr'
      categories[id] = base * cycle * Math.exp(-0.06 * years) * (dram ? spike : Math.sqrt(spike))
    }
    const items: Record<string, number> = month > 85 ? { [ddr5.id]: categories.dram * 0.9 } : {}
    history.push({ date, source: month === 152 ? 'live' as const : 'archive' as const, categories, items })
  }
  history.push({ date: '2026-12-01', source: 'live' as const, categories: { dram: (59.433 + 42.064) / 3, module: 244.333 / 16, flash: (3.318 + 44.713) / 8.125, wafer: 13.786 / 64, card: 9.5 / 128 },
    items: Object.fromEntries(quotes.map(quote => [quote.id, quote.perGb])) })
  const csv = ['entity,code,year,memory,flash,ddrives,ssd', ...Array.from({ length: 68 }, (_, index) => {
    const year = 1956 + index
    const dram = year >= 1957 ? 3.8e15 * Math.exp(-0.47 * (year - 1957)) : ''
    const flash = year >= 2003 ? 2.7e5 * Math.exp(-0.37 * (year - 2003)) : ''
    const disk = 8.7e10 * Math.exp(-0.38 * (year - 1956))
    const ssd = year >= 2013 ? 694 * Math.exp(-0.31 * (year - 2013)) : ''
    return `World,OWID_WRL,${year},${dram},${flash},${disk},${ssd}`
  })].join('\n')
  return { quotes, history, longRun: parseLongRunCsv(csv), archive: { captures: 144, examined: running ? 40 : 144, running } }
}
