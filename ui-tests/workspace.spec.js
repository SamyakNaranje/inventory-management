const {test,expect}=require('@playwright/test');
test('workspace navigation and honest unavailable state',async({page})=>{
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Home',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Add item',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Items',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'New item',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('No data was saved');
 await expect(page.getByRole('searchbox')).toBeDisabled();
 for(const name of ['Sales','Purchases','Parties','Payments','Expenses','Reports','Settings','Home']){
  await page.getByRole('button',{name,exact:true}).click();
  await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
 }
});
