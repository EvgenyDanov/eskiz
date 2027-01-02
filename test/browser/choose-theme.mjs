// Theme picker is a native select. Wait for persisted preference after selection.
export async function chooseTheme(page,target) {
 const select=page.locator('#theme-toggle')
 await select.waitFor()
 if(await select.inputValue()!==target)await select.selectOption(target)
 await page.waitForFunction(mode=>document.documentElement.dataset.theme===mode&&document.querySelector('#theme-toggle').value===mode&&!document.querySelector('#theme-toggle').disabled,target)
}
