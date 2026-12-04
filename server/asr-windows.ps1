[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'
$engine = $null
try {
  Add-Type -AssemblyName System.Speech
  $info = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Where-Object { $_.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
  if (-not $info) { throw 'Windows 未安装中文语音识别组件' }
  $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $engine.SetInputToWaveFile($env:CLAUDIO_SPEECH_INPUT)
  $parts = [System.Collections.Generic.List[string]]::new()
  while ($true) {
    try { $result = $engine.Recognize([TimeSpan]::FromSeconds(15)) } catch { if ($parts.Count -gt 0) { break }; throw }
    if (-not $result) { break }
    if ($result.Text) { $parts.Add($result.Text) }
  }
  $text = [String]::Join('', $parts)
  if (-not $text) { throw '没有识别到清晰语音，请靠近麦克风再试' }
  @{ok=$true;text=$text;provider='windows'} | ConvertTo-Json -Compress
} catch {
  @{ok=$false;error=$_.Exception.Message} | ConvertTo-Json -Compress
} finally { if ($engine) { $engine.Dispose() } }
