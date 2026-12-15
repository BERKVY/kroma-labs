' KROMA // LABS: silent start (no console window). Stop it with Stop-KROMA.bat.
Option Explicit
Dim fso, sh, root, code, logPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = root
On Error Resume Next
code = sh.Run("node scripts\launch.mjs --detach", 0, True)
If Err.Number <> 0 Then
  MsgBox "Node.js 20 or newer is required: https://nodejs.org", vbExclamation, "KROMA // LABS"
ElseIf code <> 0 Then
  logPath = root & "\.kroma\launcher.log"
  MsgBox "KROMA could not start. Details: " & logPath, vbExclamation, "KROMA // LABS"
End If
