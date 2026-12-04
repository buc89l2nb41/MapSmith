// Opens the Windows folder picker on this PC and returns the chosen path (null: cancelled).
// A web page cannot read the full path of a folder, so the server on the same PC asks for it.
import { execFile } from 'node:child_process';

export const canPickFolder = process.platform === 'win32';
export const PICK_TITLE = '맵을 저장할 폴더 고르기';

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class OpenDialog { }
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItem { void BindToHandler(); void GetParent(); void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name); }
[ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IFileDialog {
  [PreserveSig] int Show(IntPtr owner);
  void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
  void SetOptions(uint o); void GetOptions(out uint o);
  void SetDefaultFolder(IShellItem i); void SetFolder(IShellItem i); void GetFolder(); void GetCurrentSelection();
  void SetFileName(); void GetFileName(); void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t);
  void SetOkButtonLabel(); void SetFileNameLabel(); void GetResult(out IShellItem i);
}
public static class FolderPicker {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr ctx, ref Guid id, out IShellItem item);
  public static string Pick(IntPtr owner, string title, string start) {
    var d = (IFileDialog)new OpenDialog();
    uint o; d.GetOptions(out o); d.SetOptions(o | 0x20 | 0x40); // folders only, real paths only
    d.SetTitle(title);
    if (!String.IsNullOrEmpty(start) && System.IO.Directory.Exists(start)) { var id = typeof(IShellItem).GUID; IShellItem s; SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out s); d.SetFolder(s); }
    if (d.Show(owner) != 0) return "";
    IShellItem r; d.GetResult(out r); string p; r.GetDisplayName(0x80058000, out p); return p;
  }
}
'@
$f = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen' }
$f.Show(); $f.Activate()
[Console]::Out.Write([FolderPicker]::Pick($f.Handle, $env:MAPSMITH_PICK_TITLE, $env:MAPSMITH_PICK_START))
$f.Close()
`;

let open = false;
export function pickFolder(start = '') {
  if (!canPickFolder) throw new Error('이 PC에서는 폴더 선택 창을 열 수 없습니다. 경로를 적어 주세요.');
  if (open) throw new Error('폴더 선택 창이 이미 열려 있습니다.');
  open = true;
  const env = { ...process.env, MAPSMITH_PICK_TITLE: PICK_TITLE, MAPSMITH_PICK_START: String(start).replaceAll('/', '\\') };
  return new Promise((ok, bad) => execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', SCRIPT], { env, windowsHide: true, encoding: 'utf8' }, (err, out, stderr) => {
    open = false;
    if (err) { console.error('pick folder:', stderr || err.message); bad(new Error('폴더 선택 창을 열지 못했습니다. 경로를 적어 주세요.')); } else ok(out.replace(/^﻿/, '').trim() || null);
  }));
}
