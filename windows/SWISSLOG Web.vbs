' SWISSLOG Web : ouvre le log dans une fenetre d'application (Edge, sinon Chrome, sinon le navigateur par defaut)
Dim sh, fso, port, url, base, f
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
port = "9100"
If fso.FileExists(base & "\port.txt") Then
  Set f = fso.OpenTextFile(base & "\port.txt", 1)
  If Not f.AtEndOfStream Then port = Trim(f.ReadLine)
  f.Close
End If
url = "http://localhost:" & port & "/"
On Error Resume Next
sh.Run "msedge --app=" & url, 1, False
If Err.Number <> 0 Then
  Err.Clear
  sh.Run "chrome --app=" & url, 1, False
  If Err.Number <> 0 Then
    Err.Clear
    sh.Run url, 1, False
  End If
End If
