const {test,expect}=require('@playwright/test');
test('anonymous users see login',async({page})=>{
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Sign in'})).toBeVisible();
 await expect(page.getByLabel('Username')).toBeVisible();
 await expect(page.getByLabel('Password')).toBeVisible();
});
