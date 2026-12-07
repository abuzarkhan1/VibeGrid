param(
  [Parameter(Mandatory = $true, Position = 0)] [string] $Executable,
  [Parameter(ValueFromRemainingArguments = $true)] [string[]] $TestArguments
)
$ErrorActionPreference = 'Stop'
$manifest = Join-Path $env:RUNNER_TEMP 'vibegrid-test.manifest'
$mt = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\mt.exe' | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if (-not $mt) { throw 'Windows SDK manifest tool was not found' }
& $mt -nologo -manifest $manifest "-outputresource:$($Executable);#1"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $Executable @TestArguments
exit $LASTEXITCODE
