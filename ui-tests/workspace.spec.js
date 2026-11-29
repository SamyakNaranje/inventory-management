const {test,expect}=require('@playwright/test');
test('anonymous users see login',async({page})=>{
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Sign in'})).toBeVisible();
 await expect(page.getByLabel('Username')).toBeVisible();
 await expect(page.getByLabel('Password')).toBeVisible();
});

test('standalone workspace prints labels and reprints an invoice without saving it again', async ({page}) => {
 const path = require('node:path');
 const workspace = path.join(__dirname, '../src/main/resources/static/vm');
 await page.route('**/vm-test/*', route => {
  const asset = new URL(route.request().url()).pathname.split('/').at(-1);
  return route.fulfill({path: path.join(workspace, asset || 'index.html')});
 });
 await page.addInitScript(() => {
  window.printed = [];
  window.print = () => window.printed.push(document.querySelector('#printout').textContent);
 });
 await page.goto('/vm-test/');
 const navigation = page.getByRole('navigation');
 await navigation.getByRole('link', {name:'Items', exact:true}).click();
 const item = page.locator('#item');
 for (const [name, value] of Object.entries({name:'Test product', barcode:'000051', mrp:'150', price:'100', cost:'60', stock:'2'})) {
  await item.locator(`[name="${name}"]`).fill(value);
 }
 await item.getByRole('button', {name:'Save item'}).click();
 await page.getByRole('button', {name:'Print labels'}).click();

 await navigation.getByRole('link', {name:'Sales', exact:true}).click();
 const scan = page.getByLabel('Scan barcode or enter code');
 await scan.fill('000051');
 await scan.press('Enter');
 await page.getByRole('button', {name:'Save bill'}).click();
 await navigation.getByRole('link', {name:'Billbook', exact:true}).click();
 await page.getByRole('button', {name:'Print', exact:true}).click();

 const printed = await page.evaluate(() => window.printed);
 expect(printed).toHaveLength(3);
 expect(printed[0]).toContain('000051');
 expect(printed[1]).toContain('INV-00001');
 expect(printed[2]).toEqual(printed[1]);
 await expect(page.locator('#record-list tbody tr')).toHaveCount(1);
 await page.getByLabel('Bill number').fill(' inv-00001 ');
 await page.getByRole('button', {name:'Find bill'}).click();
 await expect(page.locator('#bill-preview')).toContainText('Test product');
 await page.getByLabel('Bill number').fill('INV-99999');
 await page.getByRole('button', {name:'Find bill'}).click();
 await expect(page.locator('#notice')).toContainText('was not found');

 await navigation.getByRole('link', {name:'Settings', exact:true}).click();
 const logo = await page.evaluate(() => {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 300;
  const context = canvas.getContext('2d');
  context.fillStyle = '#111';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
 });
 await page.getByLabel('Logo image').setInputFiles({name:'bill-logo.png', mimeType:'image/png', buffer:Buffer.from(logo, 'base64')});
 await page.getByRole('button', {name:'Save bill logo'}).click();
 await expect(page.getByAltText('Current bill logo')).toBeVisible();
 await navigation.getByRole('link', {name:'Billbook', exact:true}).click();
 await page.getByLabel('Bill number').fill('INV-00001');
 await page.getByRole('button', {name:'Find bill'}).click();
 await page.getByRole('button', {name:'Print this bill'}).click();
 await expect(page.locator('#printout .receipt:not(.thermal) .receipt-logo')).toHaveAttribute('src', /^data:image\/png;base64,/);
 await navigation.getByRole('link', {name:'Settings', exact:true}).click();
 await page.getByLabel('Receipt paper').selectOption('80mm');
 await page.getByRole('button', {name:'Save settings'}).click();
 await navigation.getByRole('link', {name:'Billbook', exact:true}).click();
 await page.getByLabel('Bill number').fill('INV-00001');
 await page.getByRole('button', {name:'Find bill'}).click();
 await page.getByRole('button', {name:'Print this bill'}).click();
 await page.setViewportSize({width:272, height:800});
 await page.emulateMedia({media:'print'});
 const receipt = page.locator('#printout .thermal');
 const thermalLogo = receipt.getByAltText('VM Enterprises bill logo');
 await expect(thermalLogo).toBeVisible();
 expect(await thermalLogo.evaluate(img => ({position:img.parentElement.firstElementChild === img, width:img.getBoundingClientRect().width})))
  .toEqual({position:true, width:272});
 await expect(receipt.locator('.thermal-item')).toContainText('Test product');
 await expect(receipt.locator('.thermal-item')).toContainText('MRP ₹150.00');
 await expect(receipt.locator('.thermal-item')).toContainText('Selling price ₹100.00 / unit');
 await expect(receipt.locator('.thermal-line-total strong')).toContainText('₹100.00');
 expect(await receipt.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(272);
});


test('Spring workspace archives checkout and looks up the bill from a fresh browser', async ({page}) => {
 const path = require('node:path');
 const workspace = path.join(__dirname, '../src/main/resources/static/vm');
 await page.route('**/vm/*', route => {
  const asset = new URL(route.request().url()).pathname.split('/').at(-1);
  if (asset === 'csrf') return route.fulfill({json:{header:'X-CSRF-TOKEN', value:'test-csrf'}});
  return route.fulfill({path:path.join(workspace, asset === 'workspace' ? 'index.html' : asset)});
 });
 await page.route('**/api/v1/dashboard/businesses', route => route.fulfill({json:[{id:42, name:'VM Enterprises'}]}));
 let archive;
 await page.route('**/api/v1/businesses/42/workspace-bills', async route => {
  expect(route.request().method()).toBe('POST');
  expect(await route.request().headerValue('x-csrf-token')).toBe('test-csrf');
  const draft = route.request().postDataJSON();
  archive = {number:'VM-INV-00421', draft, amounts:{net:10000, tax:0, discount:0, total:10000},
   gst:{mode:'unclassified', cgst:0, sgst:0, igst:0, unclassified:0}};
  await route.fulfill({json:archive});
 });
 await page.route('**/api/v1/businesses/42/workspace-bills/VM-INV-00421', route =>
  route.fulfill(archive ? {json:archive} : {status:404}));
 await page.addInitScript(() => { window.print = () => {}; });
 await page.goto('/vm/workspace#Items');
 const item = page.locator('#item');
 for (const [name, value] of Object.entries({name:'Archived product', barcode:'ARCH-01', mrp:'150', price:'100', cost:'60', stock:'2'})) {
  await item.locator(`[name="${name}"]`).fill(value);
 }
 await item.getByRole('button', {name:'Save item'}).click();
 await page.getByRole('navigation').getByRole('link', {name:'Sales', exact:true}).click();
 const scan = page.getByLabel('Scan barcode or enter code');
 await scan.fill('ARCH-01');
 await scan.press('Enter');
 await page.getByRole('button', {name:'Save bill'}).click();
 await expect(page.locator('#notice')).toContainText('VM-INV-00421 saved');
 expect(archive.draft.lines[0].name).toBe('Archived product');
 expect(archive.draft.paid).toBe(10000);
 await page.evaluate(() => localStorage.removeItem('vm-enterprises.v1'));
 await page.goto('/vm/workspace#Billbook');
 await page.reload();
 await expect(page.getByLabel('Billing business')).toHaveValue('42');
 await page.getByLabel('Bill number').fill('vm-inv-00421');
 await page.getByRole('button', {name:'Find bill'}).click();
 await expect(page.locator('#bill-preview')).toContainText('Archived product');
 await expect(page.getByRole('button', {name:'Print this bill'})).toBeVisible();
});

test('Connected Devices shows local queues and tests scanner input without a sale', async ({page}) => {
 const path = require('node:path');
 const workspace = path.join(__dirname, '../src/main/resources/static/vm');
 await page.route('**/vm/*', route => {
  const asset = new URL(route.request().url()).pathname.split('/').at(-1);
  return route.fulfill({path:path.join(workspace, asset === 'workspace' ? 'index.html' : asset)});
 });
 await page.route('**/api/v1/dashboard/businesses', route => route.fulfill({json:[{id:42, name:'VM Enterprises'}]}));
 let discovered = false;
 await page.route('**/api/v1/workspace/devices', route => route.fulfill({json: discovered ? {
  printers: [{name:'Sample Thermal Printer', defaultPrinter:true, acceptingJobs:true}],
  scanners: ['Sample Barcode Scanner']
 } : {printers:[], scanners:[]}}));
 await page.addInitScript(() => {
  window.printed = [];
  window.print = () => window.printed.push(document.querySelector('#printout').textContent);
 });
 await page.goto('/vm/workspace#Settings');
 await expect(page.locator('#printer-status')).toContainText('No printer queues found');
 discovered = true;
 await page.getByRole('button', {name:'Refresh devices'}).click();
 await expect(page.locator('#printer-status')).toContainText('Sample Thermal Printer · Default');
 await expect(page.locator('#scanner-status')).toContainText('Sample Barcode Scanner');
 const scanner = page.getByLabel('Scan a test barcode');
 await scanner.fill('000247');
 await scanner.press('Enter');
 await expect(page.locator('#scan-test-status')).toContainText('000247');
 await page.getByRole('button', {name:'Test print'}).click();
 expect(await page.evaluate(() => window.printed[0])).toContain('Printer test');
 expect(await page.evaluate(() => JSON.parse(localStorage.getItem('vm-enterprises.v1'))?.documents ?? [])).toHaveLength(0);
});
