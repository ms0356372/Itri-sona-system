import {Download} from 'lucide-react';
import {SLOT_GROUP} from '../schedule/rules';
import {abdominalHeaders, downloadImportTemplate, labHeaders, otherResultHeaders, templates, type ImportTemplateKind} from './templates';

const exampleSlot = Object.keys(SLOT_GROUP)[0];

export function ImportFormatHelp({kind, onError}: {kind: ImportTemplateKind; onError: (message: string) => void}) {
  const {required, optional} = templates[kind];
  return <div className="mb-3 space-y-1 rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">
    <p><b>檔案格式</b> 支援 .xlsx / .xls，使用第一張工作表，第一列為欄位名稱。</p>
    <p><b>{kind === 'history' ? '必要表頭' : '必要欄位'}</b> {required.join('、')}</p>
    {optional.length > 0 && <p><b>選填欄位</b> {optional.join('、')}</p>}
    {kind === 'master' && <>
      <p>工號請使用文字格式以保留前導 0（如 00125）。必要欄位不得空白，工號不可重複。</p>
      <p>排程比對使用「活動項目(原始)」，整理後的檢查項目取自「項目」。</p>
    </>}
    {kind === 'daily' && <>
      <p>請僅放入目前健檢場次當日的排程，排程日期應與場次相同。</p>
      <p>工號請使用文字格式以保留前導 0。日期建議 YYYY-MM-DD（如 2026-12-28），時段如 {exampleSlot}。</p>
    </>}
    {kind === 'history' && <>
      <p>工號及身分證號碼欄位皆須存在，每筆至少填寫其中一個。姓名及有效開單日必填。</p>
      <p>檔案至少需有一個可辨識的超音波結果欄位，依實際檢查項目填寫結果即可。</p>
      <p>開單日建議 YYYY-MM-DD，工號及身分證號碼建議使用文字格式。</p>
      <details>
        <summary className="cursor-pointer font-bold">支援的超音波結果欄位</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>{abdominalHeaders.join('、')}（也接受「腹部超音波(其他)」）</li>
          <li>{otherResultHeaders.join('、')}</li>
          <li>{labHeaders.join('、')}為腹部資料的選填補充欄位，不能單獨作為超音波結果。</li>
        </ul>
      </details>
    </>}
    <button type="button" className="inline-flex min-h-11 max-w-full items-center gap-2 rounded px-1 text-left font-bold text-teal-800 underline underline-offset-2 hover:text-teal-950 focus-visible:outline-teal-700" onClick={async () => {
      try {
        await downloadImportTemplate(kind);
      } catch {
        onError('無法下載空白 Excel 範本，請稍後重試。');
      }
    }}><Download size={16} className="shrink-0" aria-hidden="true"/>下載空白 Excel 範本</button>
  </div>;
}
