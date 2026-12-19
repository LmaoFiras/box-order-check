# Windows package

The Windows x64 executable contains the frontend, local OCR assets, server, and Node.js runtime. It extracts its application files under `%LOCALAPPDATA%\PurePackBoxes\app` on first launch. Workspace data is stored separately under `%LOCALAPPDATA%\PurePackBoxes\data`.

Double-click the executable, keep its window open, and use **Copy setup token** to create the first administrator. **Open workspace** reopens the browser. Closing the launcher stops the local server. Each Windows user has a separate workspace on that computer.

The launcher is unsigned. Verify its source and checksum before running it if Windows displays a SmartScreen warning. The package contains no existing workspace records or API key.

## Build and verify

Install the project dependencies with `npm ci`. Provide the directory of an extracted official Windows x64 Node.js distribution containing `node.exe` and `LICENSE`. Verify the runtime against the distributor's published checksum before building.

```powershell
./scripts/build-windows-package.ps1 -NodeDirectory C:\path\to\node-win-x64 -OutputFile C:\path\to\Pure-Pack-Boxes-Windows-x64.exe
./scripts/verify-windows-package.ps1 -PackageFile C:\path\to\Pure-Pack-Boxes-Windows-x64.exe
```

The build uses the Windows .NET Framework C# compiler. The verification script extracts the embedded payload into an isolated temporary directory, checks the assets, starts a loopback-only server, and tests first-admin setup and sign-in. It removes the temporary directory afterward. The output path must not already exist.
