<#
  Nettoyage des magnets d'un compte AllDebrid, depuis TON PC (ta clé API ne part que vers api.alldebrid.com).

  Utilisation (PowerShell) :
    powershell -ExecutionPolicy Bypass -File .\nettoyer-magnets.ps1            # liste seulement, ne supprime rien
    powershell -ExecutionPolicy Bypass -File .\nettoyer-magnets.ps1 -Morts     # supprime les magnets en échec et expirés
    powershell -ExecutionPolicy Bypass -File .\nettoyer-magnets.ps1 -Tout      # supprime TOUS les magnets du compte

  La clé API se crée sur https://alldebrid.com/apikeys/ ; le script la demande sans l'afficher ni l'enregistrer.
#>
param([switch]$Morts, [switch]$Tout)

$ErrorActionPreference = 'Stop'
$api = 'https://api.alldebrid.com'
$secure = Read-Host -AsSecureString 'Clé API AllDebrid'
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$headers = @{ Authorization = "Bearer $key" }

function Call($path, $body) {
  Start-Sleep -Milliseconds 400   # AllDebrid sanctionne les rafales
  $r = Invoke-RestMethod -Method Post -Uri "$api$path`?agent=laststream-clean" -Headers $headers -Body $body
  if ($r.status -ne 'success') { throw "AllDebrid : $($r.error.code) - $($r.error.message)" }
  return $r.data
}

$data = Call '/v4.1/magnet/status' @{}
$magnets = @($data.magnets)
Write-Host ""
Write-Host "Magnets vus par l'API : $($magnets.Count)"
$magnets | Group-Object { if ($_.statusCode -le 3) { 'En cours' } elseif ($_.statusCode -eq 4) { 'Prêt' } elseif ($_.statusCode -eq 15) { 'Expiré' } else { 'En échec' } } |
  ForEach-Object { Write-Host ("  {0,-9} {1}" -f $_.Name, $_.Count) }

# Essai d'ajout d'un magnet de test (Big Buck Bunny, libre) pour lire l'erreur exacte de la limite, puis retrait.
try {
  $up = Call '/v4/magnet/upload' @{ 'magnets[]' = 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c' }
  $m = @($up.magnets)[0]
  if ($m.error) { Write-Host "Ajout refusé : $($m.error.code) - $($m.error.message)" -ForegroundColor Red }
  else {
    Write-Host "Ajout d'un magnet de test : OK, la limite n'est plus atteinte." -ForegroundColor Green
    if (-not ($magnets | Where-Object { "$($_.id)" -eq "$($m.id)" })) { Call '/v4/magnet/delete' @{ id = $m.id } | Out-Null }
  }
} catch { Write-Host "Ajout refusé : $_" -ForegroundColor Red }

if (-not ($Morts -or $Tout)) { Write-Host "`nRien supprimé (ajoute -Morts ou -Tout)."; exit 0 }

$cibles = if ($Tout) { $magnets } else { $magnets | Where-Object { $_.statusCode -ge 5 } }
Write-Host "`nSuppression de $(@($cibles).Count) magnet(s)…"
$ok = 0
foreach ($m in $cibles) {
  try { Call '/v4/magnet/delete' @{ id = $m.id } | Out-Null; $ok++ } catch { Write-Host "  $($m.id) : $_" -ForegroundColor Yellow }
}
Write-Host "Supprimés : $ok"
