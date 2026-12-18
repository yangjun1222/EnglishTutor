# Default Website Tutor Resources (`/public/tutors/`)

Place default teacher bundles here so first-time visitors immediately have working digital tutors (`tutorA` and `tutorB`) without uploading files manually:

```
public/tutors/
├── tutorA/                  # Claire (Tutor A)
│   ├── manifest.json        # ROI box, 6 lip landmarks, livingVideo tracks, frameFiles map
│   ├── base.webp            # (or base.png / base.jpg)
│   ├── living.mp4           # Optional 6–8s silent breathing/blinking video base
│   └── visemes/
│       ├── V00.webp         # (or .png)
│       ├── V01.webp
│       └── ...
└── tutorB/                  # David (Tutor B)
    ├── manifest.json
    ├── base.webp
    ├── living.mp4
    └── visemes/
        └── ...
```

## How to Populate These Folders From Your Browser

1. Open **Asset Factory (素材工坊)** in your browser where your tutors are already configured.
2. Select **Tutor A** and click **Export ZIP (导出 ZIP)**. The downloaded `tutorA-viseme-bundle.zip` includes `manifest.json` (with calibrated `mouthRoi`, `lipLandmarks`, and `livingVideo` tracking data), `base.*`, `visemes/*`, and `living.mp4`.
3. Select **Tutor B** and click **Export ZIP (导出 ZIP)**.
4. Unzip `tutorA-viseme-bundle.zip` into `public/tutors/tutorA/` and `tutorB-viseme-bundle.zip` into `public/tutors/tutorB/`.

Whenever a user edits any photo, video, ROI box, or landmark in their browser, the changes are automatically saved to that user's local IndexedDB and override these site defaults. Clicking **Reset / Restore Default** clears the browser override and reverts to the site defaults.
