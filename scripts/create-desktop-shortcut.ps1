# Puts a "KROMA // LABS" shortcut on the desktop (starts the server silently and
# opens http://localhost:3000). Run:
#   powershell -ExecutionPolicy Bypass -File scripts\create-desktop-shortcut.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
# "/" is not allowed in file names: U+2215 (division slash) looks the same.
$slash = [char]0x2215
$final = Join-Path $desktop "KROMA $slash$slash LABS.lnk"
# WScript.Shell only writes ANSI paths, so create it under a plain name in TEMP and move it.
$temp = Join-Path $env:TEMP ("kroma-" + [guid]::NewGuid().ToString('N') + ".lnk")

$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut($temp)
$lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$lnk.Arguments = '"' + (Join-Path $root 'Start-KROMA.vbs') + '"'
$lnk.WorkingDirectory = $root
$lnk.IconLocation = (Join-Path $root 'scripts\kroma.ico') + ',0'
$lnk.Description = 'KROMA // LABS - color grading and social delivery studio'
$lnk.Save()
Move-Item -LiteralPath $temp -Destination $final -Force
Write-Host "Shortcut created: $final"
