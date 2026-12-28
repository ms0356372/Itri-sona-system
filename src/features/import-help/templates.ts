const extension = ['院內分機'];
export const abdominalHeaders = ['腹部超音波', '腹部超音波(肝)', '腹部超音波(膽)', '腹部超音波(胰)', '腹部超音波(脾)', '腹部超音波(腎)', '腹部超音波(其它)'];
export const labHeaders = ['HBsAg', 'Anti-HBs', 'Anti-HCV'];
export const otherResultHeaders = [
  '甲狀腺超音波', '甲狀腺超音波評語', '前列腺超音波', '前列腺超音波評語',
  '婦產科超音波', '婦產科超音波評語', '乳房超音波', '乳房超音波結果分類', '乳房超音波(左)', '乳房超音波(右)',
];

const templates = {
  master: {name: '公司大名單', required: ['工號', '姓名', '身分證', '性別', '活動項目(原始)', '項目'], optional: extension},
  daily: {name: '每日排程', required: ['人員工號', '人員姓名', '排程日期', '排程時段', '活動項目'], optional: extension},
  history: {name: '歷年超音波資料', required: ['姓名', '工號', '身分證號碼', '開單日'], optional: []},
};

export type ImportTemplateKind = keyof typeof templates;
export {templates};

export async function downloadImportTemplate(kind: ImportTemplateKind) {
  const xlsx = await import('xlsx');
  const template = templates[kind];
  const headers = [...template.required, ...template.optional];
  if (kind === 'history') headers.push(...abdominalHeaders, ...labHeaders, ...otherResultHeaders);
  const sheet = xlsx.utils.aoa_to_sheet([headers]);
  sheet['!cols'] = headers.map(header => ({wch: Math.max(12, header.length * 2 + 2)}));
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, sheet, template.name);
  xlsx.writeFile(book, `${template.name}_空白範本.xlsx`);
}
