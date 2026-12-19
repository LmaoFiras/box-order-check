import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { printSheetHtml } from '../src/printLayout.mjs';

const source = file => readFile(new URL('../src/'+file,import.meta.url),'utf8');

test('removed controls stay out of intake, progress and print', async () => {
  const [app,progress,settings,review,feedback,clients,finance]=await Promise.all(
    ['App.jsx','WorkspaceControls.jsx','WorkspaceTutorial.jsx','GeneratedJobReview.jsx','IntakeFeedback.jsx','ClientsPage.jsx','FinanceReports.jsx'].map(source)
  );
  assert.doesNotMatch(app,/AiReading|Configure key|Use OpenAI to read this PO/);
  assert.match(settings,/<AiReading\s*\/>/);
  assert.doesNotMatch(progress,/Ready for production/);
  assert.doesNotMatch(app,/Starting time|Ending time|Current price/);
  assert.doesNotMatch(review,/Starting time|Ending time|Current price/);
  assert.doesNotMatch(feedback,/optional AI reader accepts files/i);
  assert.doesNotMatch(clients,/Payment terms in days/i);
  assert.doesNotMatch(finance,/Unpriced lines/i);
  assert.match(review,/\['jobNo','Job number'\]/);
  assert.match(review,/jobOrderDetails\?\.jobNo[\s\S]*?readOnly/);
  const filters=await source('orderFilters.mjs');
  assert.match(filters,/\['All orders', 'Awaiting production', 'Needs review', 'Returned', 'In production', 'Completed', 'On hold'/);
  assert.doesNotMatch(app,/FinancePanel|savePrivateOrder/);
  assert.doesNotMatch(app,/\['All orders', 'Needs review', 'Returned', 'Approved'/);
  const html=printSheetHtml({lineItems:[{job:{startingTime:'08:00',endingTime:'17:00',currentPrice:'99'}}]});
  assert.doesNotMatch(html,/Starting Time|Ending Time|Current Price|08:00|17:00|>99</);
});

test('review uses inline required labels and a bounded ply selector', async () => {
  const [review,app,layout] = await Promise.all(['GeneratedJobReview.jsx','App.jsx','workspace-layout.css'].map(source));
  assert.doesNotMatch(review,/PO dimension type/);
  assert.match(review,/key === 'ply'[\s\S]*?<select[\s\S]*?plyOptions.map/);
  assert.match(review,/field-label[\s\S]*?required-mark[\s\S]*?\{label\}/);
  assert.doesNotMatch(app,/isAdmin \? \['Deleted'\]/);
  assert.match(layout,/\.workspace-header\s*\{\s*position:static/);
  assert.match(layout,/\.order-filter-button.selected\s*\{[\s\S]*?box-shadow/);
});

test('dark workflow badges maintain readable text contrast', async () => {
  const css=await source('styles.css');
  const luminance=hex=>{
    const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255)
      .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  };
  for (const tone of ['approved','completed','production','review']) {
    const match=css.match(new RegExp('\\[data-theme=dark\\] \\.risk-pill\\.order-tone-'+tone+'(?:,[^{]+)?\\{background:(#[a-f0-9]{6});color:(#[a-f0-9]{6});','i'));
    assert.ok(match,'Missing dark '+tone+' badge');
    const values=[luminance(match[1]),luminance(match[2])].sort((a,b)=>b-a);
    assert.ok((values[0]+.05)/(values[1]+.05)>=4.5,'Insufficient '+tone+' contrast');
  }
});

test('dark workspace uses black surfaces, white text and accessible accents', async () => {
  const css=await source('styles.css');
  const darkRoot=css.match(/:root\[data-theme=dark\]\{([^}]+)\}/)?.[1];
  assert.ok(darkRoot);
  assert.match(darkRoot,/--bx-bg:#000000/);
  assert.match(darkRoot,/--bx-fg:#ffffff/);
  assert.match(darkRoot,/--bx-accent:#a8c8ff/);
  assert.match(css,/\[data-theme=dark\] \.sidebar\{background:#080808;color:#ffffff/);
  assert.match(css,/\[data-theme=dark\] :is\(\.primary-button,\.approve-button\)\{background:#254d7d;border-color:#608fc9;color:#ffffff/);
});

test('review controls are separated and workspace settings remain role-scoped', async () => {
  const [app,settings,ai,tutorial]=await Promise.all(['App.jsx','WorkspaceTutorial.jsx','AiReading.jsx','tutorial.mjs'].map(source));
  assert.match(app,/className="needs-review-banner"/);
  assert.match(app,/<details key=\{selected.id[^}]+\} className="other-order-actions">/);
  assert.match(app,/selected.status !== 'Completed' && <button[^\n]+manageSelectedOrder/);
  assert.doesNotMatch(app,/Activity log|openAudit|setAudit/);
  assert.match(settings,/user.role === 'admin' && <AiReading/);
  assert.match(settings,/settings-section-heading[\s\S]*?Start tutorial/);
  assert.match(settings,/onChangePassword\(\)/);
  assert.match(ai,/<details className="ai-settings">/);
  assert.doesNotMatch(tutorial,/Activity log/);
});
