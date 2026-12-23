First release. Browse the photo library from an iPhone backup as a Windows app, or from a phone through a self-hosted web version. The backup is only read, never changed.

## Install on Windows

Download `iPhone-Gallery-Setup-1.0.0.exe` below and run it. It isn't code-signed, so SmartScreen may ask you to confirm. When asked for a folder, choose the `Media` folder that contains `DCIM` and `PhotoData`.

The installer was built from this tag by GitHub Actions. To check your download, compare its SHA-256 with `SHA256SUMS.txt`:

```powershell
Get-FileHash iPhone-Gallery-Setup-1.0.0.exe
```

## Use it from a phone

Follow [Web version](https://github.com/HuzaifaAzhar/iphone-gallery#web-version) in the README. It runs in Docker.

## Good to know

- Built against an iOS 17 library. Other versions are untested.
- It doesn't extract or decrypt an iTunes or Finder backup. You need the `Media` folder itself.
- Tested on an invented library and an emulated iPhone, so reports from real use are welcome.
