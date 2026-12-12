# AI conversation history

This folder contains the ChatGPT conversations used on this project: their share links and full exports of their content.

## Contents

| File | Share link | Title on the share page | Messages |
|---|---|---|---|
| `chatgpt/conversation-01.md` | https://chatgpt.com/share/6b1d1825-c768-83ee-984d-20bdaf37c6be | Refine Booking Answer | 36 (18 user, 18 assistant) |
| `chatgpt/conversation-02.md` | https://chatgpt.com/share/6b1d19ab-596c-83ee-b562-597fa61b494a | README Review | 34 (18 user, 16 assistant) |
| `chatgpt/conversation-03.md` | https://chatgpt.com/share/6b1d1a1c-9a3c-83e8-9c79-cf95ef23a107 | README Review (3) | 25 (12 user, 13 assistant) |
| `chatgpt/conversation-04.md` | https://chatgpt.com/share/6b1d1a3d-c814-83e8-b116-9a54ca91a7b8 | README Review (2) | 40 (19 user, 21 assistant) |

`chatgpt/share-links.md` lists the same four links, as they were first recorded.

All four links were accessible and all four conversations were exported: 135 messages in total.

## How the exports were made

- Each conversation was retrieved on 2026-12-12 from its public share page.
- Every message is the original text from the conversation data embedded in that page, in the original order, copied without changes. Nothing was summarised, rewritten, or reconstructed.
- Each file starts with its share link and a short header. Each message then has a "Message N · User" or "Message N · Assistant" heading. The headings, the separators, and the notes described below are the only text that was added.
- A script checked that the text of every message in each file is identical to the source data, and that the user-message count matches the count the share page reports.

## Notes on the content

- **Conversations 03 and 04 begin with an assistant reply.** The prompt before that first reply is not part of either share.
  - Conversation 03 continues from the end of conversation 04: its first user prompt is identical to the last user prompt in conversation 04, but the replies differ. They are separate conversations, not duplicates.
- **Conversation 01, message 33** had an image attachment. Share pages do not include attachments, so only the message text is exported.
- **Interactive elements.** Three assistant messages contain a checklist or a link whose text is not in the stored message:
  - conversation 01, message 20;
  - conversation 02, message 4;
  - conversation 03, message 7.

  Each of these is followed by a block marked "As displayed on the share page", which holds the full text the page shows for that message, copied unchanged.
- **"Writing" blocks.** Some assistant messages contain ChatGPT "Writing" blocks. These are kept exactly as stored, as embedded JSON with the text in `fallbackMarkdown`. The share page shows the same text as a formatted block.
- **No credentials.** No file contains API keys, passwords, tokens, or other credentials. The only password-like values are placeholders from `.env.example` and test fixtures such as `password1`.

These conversations are part of the AI-assisted development and documentation history of this project. The other AI tools used on the project are described in *My AI Usage* in the main README.
