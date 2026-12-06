Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectRoot = fso.GetParentFolderName(scriptDir)
psScript = projectRoot & "\Start-Studio-App.ps1"
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """"
exitCode = shell.Run(cmd, 0, True)
If exitCode <> 0 Then
    MsgBox "Qiyu Studio could not start. Run the regular .cmd launcher to see the error, or open data\logs\launcher_err.log and studio_err.log.", 16, "Qiyu Studio"
End If
