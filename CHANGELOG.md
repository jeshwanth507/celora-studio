# Changelog

## Batch 6 (unreleased)

- Added atomic AI usage reservations so synchronous tools, background tools, image/video/GIF conversion, and Pro video generation all count toward the daily quota.
- Sent the device timezone from web and mobile so free quota resets at local midnight.
- Made private Supabase uploads fail closed instead of returning public URLs.
- Wired share links, workspace sync, profile editing, and sign-out-other-devices into web and mobile UI.
- Completed PWA precache assets, added a real 512px icon, and removed the unused duplicated lightroom engine.
- Removed Android manifest/version `sed` rewrites from CI, enabled release minification/resource shrinking, reduced broad permissions, and added AAB artifacts.
- Added Google-only account deletion email OTP, explicit Google signup consent, generic registration OTP responses, partial-cloud-delete retry protection, and streaming account ZIP export without the old 40 MB total cap.
