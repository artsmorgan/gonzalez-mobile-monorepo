# Pruebas del ticket 181 en orden: inicia sesion (A y, si se quiere, un administrador), prueba el alcance y despues la sesion.
# Solo contra el servidor local o de pruebas. No guarda ni muestra contrasenas ni tokens. Desde apps/server:
#   powershell -ExecutionPolicy Bypass -File scripts/prueba181.ps1
param(
    [string]$Servidor = "http://localhost:3000",
    [int]$A = 3620, [int]$B = 11712,
    [int]$MarcaA = 11508740, [int]$MarcaB = 11509160
)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Invoke-Login([string]$Quien) {
    while ($true) {
        $cedula = Read-Host "Cedula de $Quien (Enter vacio para omitir)"
        if (-not $cedula) { return $null }
        $clave = Read-Host "Contrasena de $Quien" -AsSecureString
        $plana = (New-Object System.Net.NetworkCredential("", $clave)).Password
        try {
            $r = Invoke-RestMethod -Method Post -Uri "$Servidor/api/auth/login" -ContentType "application/json" -Body (@{ cedula = $cedula; password = $plana } | ConvertTo-Json)
            if ($r.accessToken) { Write-Host "Sesion de $Quien iniciada."; return $r }
            Write-Host "El servidor respondio sin token: $($r.message)"
        }
        catch {
            $detalle = $_.ErrorDetails.Message
            if (-not $detalle) { $detalle = $_.Exception.Message }
            Write-Host "No se pudo iniciar sesion: $detalle"
        }
    }
}

try {
    $sesionA = Invoke-Login "la persona A (id $A)"
    if (-not $sesionA) { Write-Host "Sin la persona A no se puede probar."; return }
    $sesionAdmin = Invoke-Login "un administrador"

    $env:PRUEBA_TOKEN_A = $sesionA.accessToken
    $env:PRUEBA_REFRESH_A = $sesionA.refreshToken
    if ($sesionAdmin) { $env:PRUEBA_TOKEN_ADMIN = $sesionAdmin.accessToken } else { Remove-Item Env:PRUEBA_TOKEN_ADMIN -ErrorAction SilentlyContinue }

    Write-Host "`n===== 1. Alcance ====="
    node scripts/probarAlcance.mjs --servidor $Servidor --a $A --b $B --marca-a $MarcaA --marca-b $MarcaB

    Write-Host "`n===== 2. Sesion (cierra todas las sesiones de A) ====="
    node scripts/probarSesion.mjs --servidor $Servidor --a $A
}
finally {
    Remove-Item Env:PRUEBA_TOKEN_A, Env:PRUEBA_REFRESH_A, Env:PRUEBA_TOKEN_ADMIN -ErrorAction SilentlyContinue
}
