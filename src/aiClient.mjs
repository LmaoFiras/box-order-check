export async function aiRequest(path, data) {
  const response = await fetch('/api/ai/' + path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'AI reading is unavailable.');
  return body;
}

export function fileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

export async function readDocumentWithAi(file) {
  if (file.size > 14 * 1024 * 1024) throw new Error('Choose a file smaller than 14 MB.');
  const { extractedPo } = await aiRequest('extract', { filename: file.name, dataUrl: await fileDataUrl(file) });
  return { text: '', method: 'OpenAI', confidence: null, extractedPo, lineItems: extractedPo.lineItems };
}
