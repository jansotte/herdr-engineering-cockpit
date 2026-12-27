# A stand-in agent for integration tests: reports status like an agent (OSC 7501), changes a file
# in its working folder, and writes handover notes into TASK.md when asked. No model is called.
param([string]$Provider = "fake", [string]$TaskDir = "", [Parameter(ValueFromRemainingArguments = $true)]$Rest)
$e = [char]27; $b = [char]7
function Report($s) { Write-Host -NoNewline "$e]7501;state=$($s):app=fake-$Provider$b" }
Report "working"
Set-Content -Path "work-$Provider.txt" -Value "written by fake $Provider"
Write-Host "fake $Provider started in $(Get-Location)"
Report "idle"
while ($true) {
  $line = Read-Host
  if ($line -match "HANDOVER" -and $TaskDir) {
    Report "working"
    Add-Content -Path (Join-Path $TaskDir "TASK.md") -Value "`n### Notes from fake $Provider`n- Plan: done step 1 of 2`n- Remaining: step 2"
    Write-Host "handover notes written"
    Report "idle"
  } elseif ($line) { Write-Host "got: $line"; Report "idle" }
}
