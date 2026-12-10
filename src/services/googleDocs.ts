export interface DriveDocItem {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface LoadedGoogleDoc {
  documentId: string;
  title: string;
  plainText: string;
  endIndex: number;
  webViewLink: string;
}

interface DocParagraphElement {
  textRun?: {
    content?: string;
  };
}

interface DocStructuralElement {
  endIndex?: number;
  paragraph?: {
    elements?: DocParagraphElement[];
  };
  table?: {
    tableRows?: Array<{
      tableCells?: Array<{
        content?: DocStructuralElement[];
      }>;
    }>;
  };
}

export class GoogleApiAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleApiAuthError";
  }
}

export function extractDocIdFromInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/document\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

function extractPlainText(content: DocStructuralElement[] = []): {
  plainText: string;
  endIndex: number;
} {
  let text = "";
  let maxEndIndex = 1;

  const walk = (elements: DocStructuralElement[]) => {
    for (const el of elements) {
      if (typeof el.endIndex === "number" && el.endIndex > maxEndIndex) {
        maxEndIndex = el.endIndex;
      }
      if (el.paragraph?.elements) {
        for (const pe of el.paragraph.elements) {
          if (pe.textRun?.content) {
            text += pe.textRun.content;
          }
        }
      }
      if (el.table?.tableRows) {
        for (const row of el.table.tableRows) {
          for (const cell of row.tableCells ?? []) {
            if (cell.content) {
              walk(cell.content);
            }
          }
        }
      }
    }
  };

  walk(content);
  return {
    plainText: text.replace(/\n$/, ""),
    endIndex: maxEndIndex,
  };
}

async function handleGoogleResponse(res: Response, fallbackMsg: string) {
  if (res.status === 401) {
    throw new GoogleApiAuthError(
      "សម័យចូលប្រើ Google របស់អ្នកបានផុតកំណត់។ សូមចុះឈ្មោះចូល Google ម្តងទៀត។"
    );
  }
  if (!res.ok) {
    let detail = fallbackMsg;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }
  return res.json();
}

export async function listRecentGoogleDocs(
  accessToken: string
): Promise<DriveDocItem[]> {
  const query = encodeURIComponent(
    "mimeType='application/vnd.google-apps.document' and trashed=false"
  );
  const fields = encodeURIComponent("files(id,name,modifiedTime,webViewLink)");
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&orderBy=modifiedTime%20desc&pageSize=20&fields=${fields}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  const data = await handleGoogleResponse(
    res,
    "មិនអាចទាញយកបញ្ជីឯកសារ Google Docs បានទេ។"
  );
  return (data.files ?? []) as DriveDocItem[];
}

export async function createGoogleDoc(
  accessToken: string,
  title: string
): Promise<LoadedGoogleDoc> {
  const res = await fetch("https://docs.googleapis.com/v1/documents", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title: title.trim() || "ឯកសារសំឡេងខ្មែរ",
    }),
  });
  const doc = await handleGoogleResponse(
    res,
    "មិនអាចបង្កើត Google Doc ថ្មីបានទេ។"
  );
  const { plainText, endIndex } = extractPlainText(doc.body?.content ?? []);
  return {
    documentId: doc.documentId,
    title: doc.title,
    plainText,
    endIndex,
    webViewLink: `https://docs.google.com/document/d/${doc.documentId}/edit`,
  };
}

export async function getGoogleDoc(
  accessToken: string,
  documentId: string
): Promise<LoadedGoogleDoc> {
  const res = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  const doc = await handleGoogleResponse(
    res,
    "មិនអាចអានឯកសារ Google Doc នេះបានទេ។"
  );
  const { plainText, endIndex } = extractPlainText(doc.body?.content ?? []);
  return {
    documentId: doc.documentId,
    title: doc.title,
    plainText,
    endIndex,
    webViewLink: `https://docs.google.com/document/d/${doc.documentId}/edit`,
  };
}

export async function appendTextToGoogleDoc(
  accessToken: string,
  documentId: string,
  textToAppend: string
): Promise<void> {
  if (!textToAppend) return;
  const res = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              text: textToAppend,
              endOfSegmentLocation: {},
            },
          },
        ],
      }),
    }
  );
  await handleGoogleResponse(
    res,
    "មិនអាចបញ្ជូនអត្ថបទទៅកាន់ Google Doc បានទេ។"
  );
}

export async function replaceGoogleDocContent(
  accessToken: string,
  documentId: string,
  newText: string
): Promise<void> {
  const current = await getGoogleDoc(accessToken, documentId);
  const requests: Array<Record<string, unknown>> = [];
  if (current.endIndex > 2) {
    requests.push({
      deleteContentRange: {
        range: {
          startIndex: 1,
          endIndex: current.endIndex - 1,
        },
      },
    });
  }
  if (newText.length > 0) {
    requests.push({
      insertText: {
        location: { index: 1 },
        text: newText,
      },
    });
  }
  if (requests.length === 0) return;
  const res = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requests }),
    }
  );
  await handleGoogleResponse(
    res,
    "មិនអាចធ្វើបច្ចុប្បន្នភាពអត្ថបទក្នុង Google Doc បានទេ។"
  );
}
