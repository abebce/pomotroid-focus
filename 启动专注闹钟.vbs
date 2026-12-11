Set WshShell = CreateObject("WScript.Shell")
BaseDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = BaseDir
WshShell.Run """" & BaseDir & "\electron-runtime\electron.exe"" """ & BaseDir & "\desktop-host""", 0, False
