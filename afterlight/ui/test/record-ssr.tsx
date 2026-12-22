// Test entry: built with `vite build --ssr` so node tests can render the real record component.
import { renderToStaticMarkup } from 'react-dom/server';
import { DecisionRecordView, type Ctx } from '../src/App';

export { createHandlers } from '../../forge-app/src/handlers';
export { default as fixture } from '../../forge-app/src/vendor/fixture.js';
export { buildStandaloneRecord, externalReferences, inlineImages, standaloneCss, stripInteractive } from '../src/recordExport';

/** The record exactly as the browser would serialise it for export: the <article> element only. */
export function renderRecordMarkup(c: Ctx): string {
  const all = renderToStaticMarkup(<DecisionRecordView c={c} />);
  const start = all.indexOf('<article');
  const end = all.lastIndexOf('</article>');
  if (start < 0 || end < 0) throw new Error('record did not render');
  return all.slice(start, end + '</article>'.length);
}
