// Small in-memory Google Sheets and Docs fakes for the learning control surfaces.
import assert from 'node:assert/strict';

export function fakeControlSheet(indexId = 'teaching-index-12345') {
 const sheets = [], requests = [];
 let lost = false, dropWrites = false;
 const find = id => sheets.find(s => s.properties.sheetId === id);
 function write(request) {
  if (request.addSheet) sheets.push({properties: structuredClone(request.addSheet.properties), developerMetadata: [], rows: [], validation: new Map(), protected: false});
  if (request.createDeveloperMetadata) {
   const data = request.createDeveloperMetadata.developerMetadata;
   find(data.location.sheetId).developerMetadata.push(data);
  }
  if (request.addProtectedRange) find(request.addProtectedRange.protectedRange.range.sheetId).protected = request.addProtectedRange.protectedRange.warningOnly === false;
  if (request.updateSheetProperties) Object.assign(find(request.updateSheetProperties.properties.sheetId).properties.gridProperties, request.updateSheetProperties.properties.gridProperties);
  if (request.updateCells) {
   const {start, range, rows = []} = request.updateCells;
   const sheet = find((start ?? range).sheetId);
   const row = start?.rowIndex ?? range.startRowIndex ?? 0, column = start?.columnIndex ?? range.startColumnIndex ?? 0;
   if (range) for (let i = row; i < Math.min(range.endRowIndex, sheet.rows.length); i++)
    for (let j = column; j < range.endColumnIndex; j++) if (sheet.rows[i]) sheet.rows[i][j] = '';
   rows.forEach((value, i) => {
    sheet.rows[row + i] ??= [];
    value.values.forEach((cell, j) => { sheet.rows[row + i][column + j] = cell.userEnteredValue.stringValue; });
   });
  }
  if (request.setDataValidation) {
   const {range, rule} = request.setDataValidation, sheet = find(range.sheetId);
   for (let i = range.startRowIndex; i < range.endRowIndex; i++) {
    if (rule) sheet.validation.set(i, rule.condition.values.map(v => v.userEnteredValue));
    else sheet.validation.delete(i);
   }
  }
  if (request.findReplace) {
   const {range, find: value, replacement} = request.findReplace, sheet = find(range.sheetId);
   if (sheet.rows[range.startRowIndex]?.[range.startColumnIndex] === value) sheet.rows[range.startRowIndex][range.startColumnIndex] = replacement;
  }
 }
 const values = rows => {
  const out = Array.from(rows, row => {
   const cells = Array.from(row ?? [], cell => cell ?? '');
   while (cells.length && cells.at(-1) === '') cells.pop();
   return cells;
  });
  while (out.length && !out.at(-1).length) out.pop();
  return out;
 };
 return {
  scope: 'scope', sheets, requests,
  set lost(value) { lost = value; },
  set dropWrites(value) { dropWrites = value; },
  tab: title => sheets.find(s => s.properties.title === title),
  async json(url, init) {
   if (init) {
    const body = JSON.parse(init.body);
    requests.push(...body.requests);
    if (!dropWrites) body.requests.forEach(write);
    if (lost) { lost = false; throw Error('lost sheet response'); }
    return {};
   }
   if (url.includes('/values/')) {
    const title = decodeURIComponent(url.split('/values/')[1].split('?')[0]).match(/^'([^']+)'/)[1];
    return {values: values(sheets.find(s => s.properties.title === title).rows)};
   }
   return {spreadsheetId: indexId, sheets: structuredClone(sheets.map(({properties, developerMetadata}) => ({properties, developerMetadata})))};
  },
 };
}

/** The body is a flat character list; each newline carries its paragraph's style. */
export function fakeGuideDoc(documentId = 'teaching-guide-doc-12345') {
 let chars = [{c: '\n', style: 'NORMAL_TEXT'}], revision = 1, lost = false, humanEdit = false;
 const batches = [];
 const paragraphs = () => {
  const out = [];
  let start = 1, text = '';
  chars.forEach((char, i) => {
   text += char.c;
   if (char.c === '\n') { out.push({startIndex: start, endIndex: i + 2, text, style: char.style, direction: char.direction}); start = i + 2; text = ''; }
  });
  return out;
 };
 function type(text) {
  chars.splice(chars.length - 1, 0, ...text.split('').map(c => ({c, style: 'NORMAL_TEXT'})));
  revision++;
 }
 return {
  scope: 'scope', documentId, batches, paragraphs, type,
  text: () => chars.map(char => char.c).join(''),
  set lost(value) { lost = value; },
  /** Simulate a person editing between the read and the write. */
  set humanEdit(value) { humanEdit = value; },
  async json(url, init) {
   assert.ok(url.startsWith(`https://docs.googleapis.com/v1/documents/${documentId}`), url);
   if (!init) {
    const content = paragraphs().map(p => ({startIndex: p.startIndex, endIndex: p.endIndex, paragraph: {paragraphStyle: {namedStyleType: p.style}, elements: [{textRun: {content: p.text}}]}}));
    const value = {documentId, revisionId: 'r' + revision, body: {content: [{endIndex: 1, sectionBreak: {}}, ...content]}};
    if (humanEdit) { humanEdit = false; type('הערה ידנית'); }
    return value;
   }
   const body = JSON.parse(init.body);
   if (body.writeControl.requiredRevisionId !== 'r' + revision) throw Error('conflict');
   batches.push(body);
   for (const request of body.requests) {
    if (request.deleteContentRange) {
     const {startIndex, endIndex} = request.deleteContentRange.range;
     assert.ok(startIndex >= 1 && endIndex > startIndex && endIndex <= chars.length, 'the final newline is never deleted');
     chars.splice(startIndex - 1, endIndex - startIndex);
    }
    if (request.insertText) {
     const at = request.insertText.location.index - 1;
     const style = chars.slice(at).find(char => char.c === '\n').style;
     chars.splice(at, 0, ...request.insertText.text.split('').map(c => ({c, style})));
    }
    if (request.updateParagraphStyle) {
     const {range, paragraphStyle} = request.updateParagraphStyle;
     for (const p of paragraphs()) if (p.startIndex < range.endIndex && p.endIndex > range.startIndex)
      Object.assign(chars[p.endIndex - 2], {style: paragraphStyle.namedStyleType, direction: paragraphStyle.direction});
    }
   }
   revision++;
   if (lost) { lost = false; throw Error('lost doc response'); }
   return {};
  },
 };
}
