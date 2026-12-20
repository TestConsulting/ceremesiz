param(
  [Parameter(Mandatory = $true)]
  [string] $NodePath
)
$ErrorActionPreference = 'Stop'
$node = (Resolve-Path -LiteralPath $NodePath).Path
$helper = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'recruiting-windows.cjs')).Path
if ([IO.Path]::GetFileName($node) -ne 'node.exe') { throw 'Pfad zu node.exe angeben.' }
$scheme = 'HKCU:\Software\Classes\ceremesiz-recruiting'
New-Item -Path $scheme -Force | Out-Null
Set-Item -Path $scheme -Value 'URL:Ceremesiz Recruiting'
New-ItemProperty -Path $scheme -Name 'URL Protocol' -Value '' -Force | Out-Null
$command = Join-Path $scheme 'shell\open\command'
New-Item -Path $command -Force | Out-Null
Set-Item -Path $command -Value ('"{0}" "{1}" "%1"' -f $node, $helper)
