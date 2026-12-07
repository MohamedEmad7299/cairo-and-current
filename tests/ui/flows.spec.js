import {test,expect} from '@playwright/test';
import {EXPERIENCES} from '../../src/shared.js';
const signIn=async(page,code,route='builder')=>{await page.goto('/#/'+route);await page.locator('#code').fill(code);await page.getByRole('button',{name:'Enter workspace'}).click();};
test('only Khan can proceed after previewing and selecting each experience', async ({page, isMobile}) => {
 await page.goto('/#/tours');
 const proceed = page.getByRole('button', {name: 'Proceed'});
 const khan = page.locator('#khan-card');
 await expect(proceed).toBeDisabled();
 await expect(page.locator('.tour-card')).toHaveCount(7);
 await expect(page.locator('.availability.soon')).toHaveCount(6);
 for (const [index, experience] of EXPERIENCES.entries()) {
  const {id, title, category, tagline, description, image} = experience;
  const card = page.locator(`#${id}-card`);
  await expect(card.locator('.card-title h2')).toHaveText(title);
  await expect(card.locator('.card-number')).toHaveText(`${String(index + 1).padStart(2, '0')} / ${category}`);
  await expect(card.locator('.card-sub')).toHaveText(tagline);
  if (id === 'khan') continue;
  await khan.click();
  await expect(proceed).toBeEnabled();
  if (isMobile) {
   await card.tap();
  } else {
   await card.hover();
   await expect(page.locator(`.scene-${id}`)).toHaveClass(/visible/);
   await expect(proceed).toBeEnabled();
   await card.focus();
   await card.press('Enter');
  }
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('.availability')).toHaveText('SOON');
  await expect(card.locator('.card-bottom')).toHaveText('AN EXPERIENCE IN THE MAKING');
  await expect(card.locator('.tour-description')).toHaveText(description);
  await expect(card.locator('.tour-description')).toBeVisible();
  await expect(page.locator(`.scene-${id}`)).toHaveClass(/visible/);
  await expect(page.locator('#selection-note')).toContainText(/coming soon/i);
  await expect(proceed).toBeDisabled();
  expect((await page.request.get('/images/' + image)).ok()).toBe(true);
 }
 await khan.click();
 await expect(proceed).toBeEnabled();
 await page.route('https://www.airbnb.com/**', route => route.fulfill({body: 'Booking destination verified'}));
 await proceed.click();
 await expect(page).toHaveURL('https://www.airbnb.com/experiences/6840710');
});
test('admin creates downloadable QR, scan appears and viewer gets names only',async({page,browser})=>{
 await signIn(page,'local-admin-demo');await expect(page.getByRole('heading',{name:'Guest details'})).toBeVisible();
 const name='UI Guest '+Date.now();await page.getByLabel('Guest name').fill(name);await page.getByLabel('Mobile number').fill('+201001234567');await page.getByRole('button',{name:'Generate QR code'}).click();await expect(page.locator('#qr-preview canvas')).toBeVisible();await page.screenshot({path:'test-results/builder-'+test.info().project.name+'.png',fullPage:true});
 const png=page.waitForEvent('download');await page.getByRole('button',{name:'PNG ↓',exact:true}).click();expect((await png).suggestedFilename()).toContain('.png');
 const svg=page.waitForEvent('download');await page.getByRole('button',{name:'SVG ↓',exact:true}).click();expect((await svg).suggestedFilename()).toContain('.svg');
 const stored=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('cc-session')));const res=await page.request.get('http://127.0.0.1:8787/api/records?q='+encodeURIComponent(name),{headers:{Authorization:'Bearer '+stored.token}});const record=(await res.json()).items[0];
 const visitor=await browser.newContext();const guest=await visitor.newPage();const scan=guest.waitForResponse(r=>r.url().endsWith('/api/scan'));await guest.goto('http://127.0.0.1:5173/#/tours/'+record.token);expect((await scan).status()).toBe(200);await visitor.close();
 await page.getByRole('link',{name:/Dashboard/}).click();
 const filterDateBox=await page.locator('#filters input[name="from"]').boundingBox();
 expect(filterDateBox.width).toBeGreaterThan(120);
 await page.getByRole('textbox',{name:'Search guests'}).fill(name);await page.getByRole('button',{name:'Search',exact:true}).click();await expect(page.getByText(name,{exact:true})).toBeVisible();await page.screenshot({path:'test-results/dashboard-'+test.info().project.name+'.png'});const manageBtn=page.getByRole('button',{name:'Manage '+name});await manageBtn.scrollIntoViewIfNeeded();await manageBtn.click();await expect(page.locator('.scan-entry')).toHaveCount(1);await page.getByRole('button',{name:'Close dialog'}).click();
 await page.getByRole('button',{name:/Sign out/}).click();await page.locator('#code').fill('local-viewer-demo');const payload=page.waitForResponse(r=>r.url().includes('/api/records'));await page.getByRole('button',{name:'Enter workspace'}).click();const data=await (await payload).json();for(const item of data.items){expect(item.name).toBeTruthy();expect(item.mobile).toBeUndefined();expect(item.token).toBeUndefined();expect(item.scan_count).toBeDefined();}await expect(page.locator('.stats-grid')).toBeVisible();await expect(page.getByText('+201001234567')).toHaveCount(0);await expect(page.getByRole('link',{name:'QR builder'})).toHaveCount(0);
 await page.goto('/#/builder');await expect(page).toHaveURL(/#\/dashboard/);
});
test('validation, invalid login and narrow layouts',async({page})=>{await page.goto('/#/builder');await page.locator('#code').fill('invalid');await page.getByRole('button',{name:'Enter workspace'}).click();await expect(page.getByRole('alert')).toContainText('not recognized');await page.goto('/#/tours');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`test-results/tours-${test.info().project.name}.png`,fullPage:true});});
test('tracking outage does not block the tour',async({page})=>{await page.route('**/api/scan',route=>route.abort());await page.goto('/#/tours/'+'a'.repeat(48));await expect(page.getByRole('status').filter({hasText:'could not be recorded'})).toBeVisible();await page.locator('#khan-card').click();await expect(page.getByRole('button',{name:'Proceed'})).toBeEnabled();});
test('team access navigation and footer margins on all pages',async({page})=>{
  await page.goto('/#/privacy');
  const footer=page.locator('footer.site-footer');
  await expect(footer).toBeVisible();
  const box=await footer.boundingBox();
  expect(box.x).toBeGreaterThan(10);
  const teamLink=page.locator('#team-access-link');
  await expect(teamLink).toBeVisible();
  await teamLink.click();
  await expect(page).toHaveURL(/#\/dashboard/);
  await expect(page.locator('#code')).toBeVisible();
  await page.goto('/#/tours');
  const tourFooterBox=await page.locator('footer.site-footer').boundingBox();
  expect(tourFooterBox.x).toBeGreaterThan(10);
  await page.locator('#team-access-link').click();
  await expect(page).toHaveURL(/#\/dashboard/);
});
test('admin can open security modal and change access codes with validation',async({page})=>{
  await signIn(page,'local-admin-demo','dashboard');
  const btn=page.locator('#change-passwords');
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page.locator('#password-form')).toBeVisible();

  await page.locator('#pwd-target').selectOption('viewer');
  
  // Test validation on mismatch
  await page.locator('#pwd-current').fill('local-admin-demo');
  await page.locator('#pwd-new').fill('newViewerSecret1234');
  await page.locator('#pwd-confirm').fill('differentSecret1234');
  await page.locator('#password-form button[type=submit]').click();
  await expect(page.locator('#password-error')).toContainText('not match');

  // Test reveal buttons
  const revealBtn=page.locator('.reveal-btn[data-target="pwd-new"]');
  await revealBtn.click();
  await expect(page.locator('#pwd-new')).toHaveAttribute('type','text');
  await revealBtn.click();
  await expect(page.locator('#pwd-new')).toHaveAttribute('type','password');

  // Submit valid update for viewer
  await page.locator('#pwd-confirm').fill('newViewerSecret1234');
  await page.locator('#password-form button[type=submit]').click();
  await expect(page.locator('#toast')).toContainText('updated');

  // Restore viewer code so subsequent tests remain unaffected
  await btn.click();
  await page.locator('#pwd-target').selectOption('viewer');
  await page.locator('#pwd-current').fill('local-admin-demo');
  await page.locator('#pwd-new').fill('local-viewer-demo');
  await page.locator('#pwd-confirm').fill('local-viewer-demo');
  await page.locator('#password-form button[type=submit]').click();
  await expect(page.locator('#toast')).toContainText('updated');
});
test('guest viewing pass generation and strict isolated guest dashboard',async({page})=>{
  // 1. Admin creates guest
  await signIn(page,'local-admin-demo','builder');
  const guestName='Private Guest '+Date.now();
  await page.getByLabel('Guest name').fill(guestName);
  await page.getByRole('button',{name:'Generate QR code'}).click();
  await expect(page.locator('#qr-preview canvas')).toBeVisible();

  // 2. Guest viewing pass is generated and displayed
  const passBox=page.locator('.guest-pass-card');
  await expect(passBox).toBeVisible();
  const passCodeEl=page.locator('#qr-preview .pass-code');
  await expect(passCodeEl).toBeVisible();
  const passCode=(await passCodeEl.textContent()).trim();
  expect(passCode).toMatch(/^guest_[2-9a-km-z]{8}$/);

  // 3. Admin goes to dashboard, opens guest modal, verifies pass is also there
  await page.getByRole('link',{name:/Dashboard/}).click();
  const manageBtn=page.getByRole('button',{name:'Manage '+guestName});
  await manageBtn.scrollIntoViewIfNeeded();
  await manageBtn.click();
  await expect(page.locator('dialog .pass-code')).toHaveText(passCode);
  await page.getByRole('button',{name:'Close dialog'}).click();

  // 4. Sign out
  await page.getByRole('button',{name:/Sign out/}).click();

  // 5. Guest signs in with their private viewing pass
  await page.locator('#code').fill(passCode);
  await page.getByRole('button',{name:'Enter workspace'}).click();

  // 6. Guest dashboard loads in scoped mode
  await expect(page.locator('h1')).toContainText(guestName);
  await expect(page.locator('.pill')).toHaveText('Personal guest access');
  await expect(page.locator('.directory-head h2')).toHaveText('Your invitation activity');

  // Verify only their record is displayed, and admin controls are absent
  await expect(page.locator('#records table tbody tr')).toHaveCount(1);
  await expect(page.locator('#records')).toContainText(guestName);
  await expect(page.locator('#change-passwords')).toHaveCount(0);
  await expect(page.locator('#export')).toHaveCount(0);
  await expect(page.locator('#filters')).toBeHidden();
  await expect(page.getByRole('link',{name:'QR builder'})).toHaveCount(0);
});



