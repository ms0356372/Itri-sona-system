// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import * as xlsx from 'xlsx';
import {downloadImportTemplate, type ImportTemplateKind} from '../features/import-help/templates';
import {readDailyFile, readMasterFile} from '../features/roster/excel';
import {parseHistoryFile} from '../features/history/import';

vi.mock('xlsx', async importOriginal => ({...await importOriginal<typeof import('xlsx')>(), writeFile: vi.fn()}));

const requiredHistory = ['姓名', '工號', '身分證號碼', '開單日'];
const formats = [
  ['master', '公司大名單', ['工號', '姓名', '身分證', '性別', '活動項目(原始)', '項目', '院內分機']],
  ['daily', '每日排程', ['人員工號', '人員姓名', '排程日期', '排程時段', '活動項目', '院內分機']],
  ['history', '歷年超音波資料', [
    ...requiredHistory, '腹部超音波', '腹部超音波(肝)', '腹部超音波(膽)', '腹部超音波(胰)', '腹部超音波(脾)', '腹部超音波(腎)', '腹部超音波(其它)',
    'HBsAg', 'Anti-HBs', 'Anti-HCV', '甲狀腺超音波', '甲狀腺超音波評語', '前列腺超音波', '前列腺超音波評語',
    '婦產科超音波', '婦產科超音波評語', '乳房超音波', '乳房超音波結果分類', '乳房超音波(左)', '乳房超音波(右)',
  ]],
] as const;

const writer = vi.mocked(xlsx.writeFile);
const bytes = (book: xlsx.WorkBook): ArrayBuffer => xlsx.write(book, {bookType: 'xlsx', type: 'array'});

async function downloadAndReopen(kind: ImportTemplateKind) {
  await downloadImportTemplate(kind);
  const [book, filename] = writer.mock.lastCall!;
  return {book: xlsx.read(bytes(book), {type: 'array', cellStyles: true}), filename};
}

async function filledFile(kind: ImportTemplateKind, rows: string[][]) {
  const {book, filename} = await downloadAndReopen(kind);
  xlsx.utils.sheet_add_aoa(book.Sheets[book.SheetNames[0]], rows, {origin: 'A2'});
  return new File([bytes(book)], filename);
}

describe('下載的空白 Excel 範本', () => {
  beforeEach(() => writer.mockClear());

  it.each(formats)('%s 可重開且只有一張工作表及首列表頭', async (kind, name, headers) => {
    const {book, filename} = await downloadAndReopen(kind);
    expect(writer).toHaveBeenCalledOnce();
    expect(filename).toBe(`${name}_空白範本.xlsx`);
    expect(book.SheetNames).toEqual([name]);
    const sheet = book.Sheets[name];
    expect(xlsx.utils.sheet_to_json(sheet, {header: 1})).toEqual([[...headers]]);
    const cells = Object.keys(sheet).filter(key => !key.startsWith('!'));
    expect(cells).toHaveLength(headers.length);
    expect(cells.every(key => sheet[key].t === 's' && sheet[key].f === undefined)).toBe(true);
    expect(sheet['!merges']).toBeUndefined();
    expect(sheet['!rows']?.some(row => row?.hidden) ?? false).toBe(false);
    expect(sheet['!cols']?.some(column => column?.hidden) ?? false).toBe(false);
    expect(book.Workbook?.Sheets?.[0]?.Hidden ?? 0).toBe(0);
  });

  it('填寫公司大名單後可走原匯入器，前導零為文字且分機可留白', async () => {
    const file = await filledFile('master', [['00125', '虛構甲', 'TEST-ID-1', '女', '測試方案', '測試項目']]);
    expect(await readMasterFile(file, '測試公司')).toEqual([expect.objectContaining({
      employeeNo: '00125', name: '虛構甲', nationalId: 'TEST-ID-1', gender: '女', originalActivity: '測試方案', item: '測試項目', extension: '',
    })]);
  });

  it('填寫每日排程後可走原匯入器，保留文字工號與現行時段', async () => {
    const file = await filledFile('daily', [['00125', '虛構甲', '2026-12-28', '07:30~08:00', '測試方案']]);
    expect(await readDailyFile(file)).toEqual([{
      sourceRow: 2, employeeNo: '00125', name: '虛構甲', scheduleDate: '2026-12-28', slot: '07:30~08:00', activity: '測試方案', extension: '',
    }]);
  });

  it('歷年範本支援單一身分識別及現行完整結果表頭', async () => {
    const historyHeaders = formats[2][2];
    const second = historyHeaders.map(header => ({姓名: '虛構乙', 身分證號碼: 'TEST-ID-2', 開單日: '2026-12-28', 婦產科超音波評語: '測試評語'} as Record<string, string>)[header] ?? '');
    const file = await filledFile('history', [['虛構甲', '00125', '', '2026-10-17', '測試腹部結果'], second]);
    const result = await parseHistoryFile(file);
    expect(result.missing).toEqual([]);
    expect(result.failed).toBe(0);
    expect(result.records).toEqual([
      expect.objectContaining({employeeNo: '00125', nationalId: '', date: '2026-10-17', type: '腹部超音波', values: expect.objectContaining({整體結果: '測試腹部結果'})}),
      expect.objectContaining({employeeNo: '', nationalId: 'TEST-ID-2', date: '2026-12-28', type: '婦科超音波', values: expect.objectContaining({評語: '測試評語'})}),
    ]);
  });

  it.each([
    [['姓名', '工號', '開單日', '腹部超音波'], '身份證號碼'],
    [[...requiredHistory, 'HBsAg', 'Anti-HBs', 'Anti-HCV'], '可辨識的超音波結果欄位'],
  ] as const)('歷年匯入仍回報缺欄 %j', async (headers, missing) => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([[...headers]]), '測試');
    const result = await parseHistoryFile(new File([bytes(book)], '缺欄測試.xlsx'));
    expect(result.missing).toEqual([missing]);
    expect(result.records).toEqual([]);
  });
});
