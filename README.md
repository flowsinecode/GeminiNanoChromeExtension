# GeminiNanoChromeExtension

> A Chrome extension powered by **Gemini Nano**, Chrome's built-in on-device AI model. Everything runs locally: no API key, no server, no data leaving your machine.

## Features

- **Fully on-device**: Prompts are processed locally by Chrome's built-in Gemini Nano (`LanguageModel` Prompt API).
- **No API key, no cost**: Zero external API calls or billing.
- **Side panel chat**: Streaming responses, Markdown & code block rendering, stop generation, copy, and regenerate.
- **Chat with files**: Attach text/code files, images, or audio via file picker, drag-and-drop, or clipboard paste.
- **Export chat**: Download conversations and settings as a structured `.json` file.
- **Persistent history & settings**: Saves conversations, theme, system prompt, language (`en`, `de`, `es`, `fr`, `ja`), temperature, and top-K in `chrome.storage.local`.

## Requirements

- Desktop **Google Chrome** 138 or later (`minimum_chrome_version: "138"`).
- Enough free disk space and a capable GPU/CPU for the on-device model. See the [official Chrome docs](https://developer.chrome.com/docs/ai/built-in) for hardware requirements.
- Gemini Nano model downloaded and available in Chrome.

## Installation

### Enable Gemini Nano in Chrome

1. Open `chrome://flags/#prompt-api-for-gemini-nano` and set it to **Enabled**.
2. Open `chrome://flags/#optimization-guide-on-device-model` and set it to **Enabled BypassPerfRequirement**.
3. Restart Chrome.
4. Open `chrome://components` and click **Check for update** on **Optimization Guide On Device Model** to trigger the model download.

> Flag names can vary between Chrome versions; check the official Chrome Built-in AI documentation if a flag is missing.

### Install the extension (from source)

```bash
git clone https://github.com/<your-username>/GeminiNanoChromeExtension.git
cd GeminiNanoChromeExtension
```

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the project folder.
4. Pin the extension to your toolbar and click its icon to open the side panel.

## Usage

1. Click the **Gemini Nano** icon in Chrome's toolbar to open the side panel.
2. If the model has not been downloaded yet, click **Download model** in the setup banner.
3. Type a prompt, attach files (text, code, image, or audio via the paperclip button, drag-and-drop, or paste), and press `Enter` to send (`Shift+Enter` for a newline).
4. Use the export button in the top bar to download the current chat as `.json`, or open settings to adjust output language, temperature, top-K, or system prompt.

## Project structure

```
GeminiNanoChromeExtension/
├── manifest.json
├── background.js
├── sidepanel.html
├── style.css
├── script.js
├── lang-support.txt
├── icons/
│   ├── 16.png
│   ├── 48.png
│   └── 128.png
├── LICENSE
└── README.md
```

## Tech stack

- Chrome Extension (Manifest V3, Side Panel API, Storage API)
- Chrome Built-in AI: Gemini Nano (`LanguageModel` Prompt API)
- Vanilla HTML, CSS, and JavaScript (no build step required)

## Troubleshooting

- **Model not available / "downloading"**: Check `chrome://components`, make sure **Optimization Guide On Device Model** finished downloading, then restart Chrome.
- **API unavailable**: Confirm you are running Chrome 138+ and that the required `chrome://flags` entries are enabled.

## Contributing

Issues and PRs are welcome. Fork the repo, create a branch, and open a pull request.

## License

Distributed under the **MIT** license. See `LICENSE` for details.
