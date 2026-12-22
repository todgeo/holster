export async function executeScript(tabId: number, files: string[]): Promise<void> {
    try {
        await chrome.scripting.executeScript({ target: { tabId }, files })
    } catch {
        console.warn(`Failed to execute scripts: ${files}`)
    }
}
