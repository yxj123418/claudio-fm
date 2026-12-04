# Native installer upgrade component

`UpgradeCleanup.cs` is the only active upgrade-cleanup implementation. The build compiles it into an x64 helper and embeds the helper plus a trusted release manifest catalog in Inno Setup. No PowerShell script, execution-policy adjustment, forced process termination, privilege escalation, or permanent-delete fallback is used by the installer.

The helper verifies canonical paths and every ancestor, rejects junctions, validates complete old-file hashes against known releases, probes locks before changes, tests same-volume recycle/restore with disposable samples, and verifies each recycled payload. Unknown personal files are preserved; conflicting or modified files stop the upgrade. Inno Setup keeps ownership of its uninstall metadata.

## Pending confirmation, not an active entry

- `D:\Claudio\desktop\upgrade-cleanup.ps1`: the initial unshipped PowerShell prototype. Windows blocked loading it before any cleanup operation; it is not referenced by the build and is not included in the installer. Retained pending explicit source-cleanup confirmation rather than deleted or moved.

## Validation

- `node --test tests/installer-package.test.js tests/upgrade-cleanup.test.js`
- `node scripts/verify-installer-upgrade.mjs`: isolated fresh install, 0.2.62 legacy upgrade, and same-version repair using the actual installer. It does not register an uninstall entry or change the real user profile.

Temporary probes are retained; recycling does not itself free disk space.
