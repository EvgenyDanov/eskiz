// Theme cycling supports three modes. Wait for persisted preference after each click.
export async function chooseTheme(page, target) {
 for(let i=0;i<3;i++){
  const mode=await page.locator('html').getAttribute('data-theme')
  if(mode===target)return
  await page.locator('#theme-toggle').click()
  await page.waitForFunction(previous=>document.documentElement.dataset.theme!==previous,mode)
 }
 if(await page.locator('html').getAttribute('data-theme')!==target)throw Error('Theme not selected: '+target)
}
