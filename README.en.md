# UYAP Citizen Portal Document Downloader

[Turkish documentation / Türkçe](README.md)

An independent Chrome/Chromium Manifest V3 extension that helps authorized users download documents from Türkiye's UYAP Citizen Portal, organize their local archives, and convert UDF and multi-page TIFF files to PDF locally. It is not an official product of UYAP or the Ministry of Justice of Türkiye.

## Features

- Select and download documents and attachments, including paginated document trees.
- Queue multiple cases, preserve folder structure and sanitize file names.
- Keep original documents, convert compatible files to PDF, or retain both.
- Convert UDF and multi-page TIFF locally with bundled Turkish-compatible fonts.
- Resume interrupted downloads and reuse a previous manifest for incremental downloads.
- Export a structured ZIP, or choose a local folder using the File System Access API.
- Report failed or unavailable documents without silently discarding originals.
- Use conservative request pacing and session-expiry handling.
- Optional privacy-limited diagnostic metadata for developers.

## Real-world validation

On December 26, 2026, the maintainer reported successfully downloading an archive containing 191 court documents, running the PDF conversion workflow and producing a ZIP archive. This is a single real-world experience, not a measured compatibility benchmark or a guarantee. No case identifiers, court documents, account information or personal records are published in this repository.

## Privacy and security

The extension is intended only for documents the signed-in user is already authorized to access. Its browser host permission is limited to the UYAP Citizen Portal. The application does not include analytics, telemetry, remote conversion services, or external CDN resources. Document downloads contact UYAP; conversion and packaging take place locally. The browser may retain documents, manifests and job state to support resuming downloads. See [Privacy](PRIVACY.md).

Converted PDFs are convenience copies, not substitutes for the original electronically signed files. Keep originals when authenticity or legal validity matters.

## Build and install

Requirements: Node.js 22, npm, and a Chromium browser that supports Manifest V3 and the side panel.

```bash
npm ci
npm test
npm run typecheck
npm run test:convert
npm run build
npm run pack
```

1. Open chrome://extensions (or the equivalent Chromium browser page).
2. Enable Developer mode.
3. Choose Load unpacked and select the project's dist/ folder.
4. Sign into the official UYAP Citizen Portal and open the extension's side panel.

On Windows PowerShell, use npm.cmd instead of npm if execution policy blocks the command. The pack script creates an extension ZIP in release/. Unzip the package before loading it as an unpacked extension.

**Distribution note:** This is a source release. The prebuilt extension archive is held pending clarification of an upstream Fontkit copyright notice; local builds remain possible. See [notice](licenses/fontkit-1.1.1-NOTICE.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). The project benefits from contributions that improve document format compatibility, reliability, accessibility and privacy. Please share only synthetic or fully de-identified test cases.

## License

The project's original source code is available under [Apache License 2.0](LICENSE). Third-party materials retain their respective licenses; see [NOTICE](NOTICE) and [Tinos font license](public/fonts/OFL.txt).
