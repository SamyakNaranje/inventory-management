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
});
