[CmdletBinding()]
param(
    [switch]$DryRun,
    [string]$Otp,
    [switch]$Help
)

function Show-Usage {
    @'
Publica versacompiler en npm con las comprobaciones previas.

Uso:
  .\scripts\publish.ps1
  .\scripts\publish.ps1 -DryRun
  .\scripts\publish.ps1 -Otp 123456

Si no hay sesion de npm, el script ofrece iniciar sesion en el navegador.
'@ | Write-Host
}

function Stop-Release {
    param([Parameter(Mandatory = $true)][string]$Message)

    throw $Message
}

function Write-Step {
    param([Parameter(Mandatory = $true)][string]$Message)

    Write-Host "`n>> $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([Parameter(Mandatory = $true)][string]$Message)

    Write-Host "OK: $Message" -ForegroundColor Green
}

function Assert-Command {
    param([Parameter(Mandatory = $true)][string]$Name)

    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        Stop-Release "No se encontro '$Name' en PATH."
    }
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [string[]]$Arguments = @()
    )

    & $Command @Arguments
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        Stop-Release "'$Command $($Arguments -join ' ')' termino con codigo $exitCode."
    }
}

function Invoke-Captured {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [string[]]$Arguments = @(),
        [switch]$AllowFailure
    )

    $lines = @(& $Command @Arguments 2>&1)
    $exitCode = $LASTEXITCODE
    $output = ($lines | ForEach-Object { "$_" }) -join [Environment]::NewLine

    if ($exitCode -ne 0 -and -not $AllowFailure) {
        Stop-Release "'$Command $($Arguments -join ' ')' termino con codigo ${exitCode}: $output"
    }

    [pscustomobject]@{
        ExitCode = $exitCode
        Output   = $output.Trim()
    }
}

if ($Help) {
    Show-Usage
    return
}

Push-Location
try {
    Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

    foreach ($command in @('git', 'npm', 'pnpm')) {
        Assert-Command -Name $command
    }

    if (-not (Test-Path -LiteralPath 'package.json')) {
        Stop-Release 'No se encontro package.json en la raiz del proyecto.'
    }

    try {
        $package = Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json -ErrorAction Stop
    }
    catch {
        Stop-Release "No se pudo leer package.json: $($_.Exception.Message)"
    }

    $name = [string]$package.name
    $version = [string]$package.version
    if ([string]::IsNullOrWhiteSpace($name) -or [string]::IsNullOrWhiteSpace($version)) {
        Stop-Release 'package.json debe definir name y version.'
    }

    $tag = "v$version"
    $dryRunLabel = if ($DryRun) { ' (dry-run)' } else { '' }
    Write-Step "Publicando $name@$version$dryRunLabel"

    Write-Step 'Comprobando git'
    $branch = (Invoke-Captured -Command 'git' -Arguments @('rev-parse', '--abbrev-ref', 'HEAD')).Output
    if ($branch -ne 'master') {
        Stop-Release "Estas en '$branch'; publica desde master."
    }

    $status = (Invoke-Captured -Command 'git' -Arguments @('status', '--porcelain')).Output
    if (-not [string]::IsNullOrWhiteSpace($status)) {
        Stop-Release 'Hay cambios sin commitear (git status).'
    }

    Invoke-Checked -Command 'git' -Arguments @('fetch', '--quiet', 'origin', 'master', '--tags')
    $head = (Invoke-Captured -Command 'git' -Arguments @('rev-parse', 'HEAD')).Output
    $remoteHead = (Invoke-Captured -Command 'git' -Arguments @('rev-parse', 'origin/master')).Output
    if ($head -ne $remoteHead) {
        Stop-Release 'master no coincide con origin/master: haz git pull / git push primero.'
    }

    $tagResult = Invoke-Captured -Command 'git' -Arguments @('rev-parse', '-q', '--verify', "refs/tags/$tag") -AllowFailure
    if ($tagResult.ExitCode -ne 0) {
        Stop-Release "No existe el tag $tag. Crealo: git tag -a $tag -m `"versaCompiler $version`" && git push origin $tag"
    }

    $tagCommit = $tagResult.Output
    if ($tagCommit -ne $head) {
        $ancestor = Invoke-Captured -Command 'git' -Arguments @('merge-base', '--is-ancestor', $tag, 'HEAD') -AllowFailure
        if ($ancestor.ExitCode -ne 0) {
            Stop-Release "El tag $tag no esta en la historia de master."
        }

        $sourceDiff = Invoke-Captured -Command 'git' -Arguments @(
            'diff', '--quiet', $tag, 'HEAD', '--', 'src', 'tsconfig*.json', 'README.md', 'LICENSE'
        ) -AllowFailure
        if ($sourceDiff.ExitCode -eq 1) {
            Stop-Release 'Hay cambios en src/ despues del tag. Sube la version y crea un tag nuevo.'
        }
        if ($sourceDiff.ExitCode -gt 1) {
            Stop-Release "git diff fallo con codigo $($sourceDiff.ExitCode)."
        }

        Write-Host "AVISO: Hay commits despues de $tag, pero no tocan src/: se publica igual." -ForegroundColor Yellow
    }

    $remoteTag = Invoke-Captured -Command 'git' -Arguments @('ls-remote', '--exit-code', '--tags', 'origin', $tag) -AllowFailure
    if ($remoteTag.ExitCode -ne 0) {
        Stop-Release "El tag $tag no esta en GitHub: git push origin $tag"
    }

    $changelogPattern = '^## \[' + [regex]::Escape($version) + '\]'
    if (-not (Select-String -LiteralPath 'CHANGELOG.md' -Pattern $changelogPattern -Quiet)) {
        Stop-Release "CHANGELOG.md no tiene la entrada ## [$version]."
    }
    Write-Ok "git OK (master, limpio, tag $tag publicado)"

    Write-Step 'Comprobando npm'
    $npmUserResult = Invoke-Captured -Command 'npm' -Arguments @('whoami') -AllowFailure
    if ($npmUserResult.ExitCode -ne 0) {
        Write-Host 'AVISO: No hay sesion en npm.' -ForegroundColor Yellow
        $answer = Read-Host 'Iniciar sesion ahora? Se abrira el navegador [S/n]'
        if ($answer -match '^[nN]$') {
            Stop-Release 'Sin sesion no se puede publicar. Inicia sesion con: npm login'
        }

        Invoke-Checked -Command 'npm' -Arguments @('login', '--auth-type=web')
        $npmUserResult = Invoke-Captured -Command 'npm' -Arguments @('whoami') -AllowFailure
        if ($npmUserResult.ExitCode -ne 0) {
            Stop-Release 'Sigue sin haber sesion tras npm login.'
        }
    }
    $npmUser = $npmUserResult.Output
    Write-Ok "Sesion npm: $npmUser"

    $publishedVersion = Invoke-Captured -Command 'npm' -Arguments @('view', "$name@$version", 'version') -AllowFailure
    if ($publishedVersion.ExitCode -eq 0) {
        Stop-Release "$name@$version ya esta publicado en npm. Sube la version en package.json."
    }

    $distTag = if ($version.Contains('-')) { 'next' } else { 'latest' }
    $latestVersion = Invoke-Captured -Command 'npm' -Arguments @('view', $name, 'version') -AllowFailure
    $latestLabel = if ($latestVersion.ExitCode -eq 0) { $latestVersion.Output } else { 'ninguna' }
    Write-Ok "Se publicara con dist-tag '$distTag' (actual: $latestLabel)"

    Write-Step 'Lint, tests y build'
    Invoke-Checked -Command 'pnpm' -Arguments @('lint')
    Invoke-Checked -Command 'pnpm' -Arguments @('test')
    Invoke-Checked -Command 'pnpm' -Arguments @('build')
    Invoke-Checked -Command 'pnpm' -Arguments @('audit', '--prod')

    Write-Step 'Contenido del paquete'
    $packResult = Invoke-Captured -Command 'npm' -Arguments @('pack', '--dry-run')
    $noticeLines = @($packResult.Output -split "`r?`n" | Where-Object {
        $_ -match 'npm notice (name|version|package size|unpacked size|total files)'
    })
    if ($noticeLines.Count -eq 0) {
        Stop-Release 'npm pack --dry-run no devolvio el resumen esperado.'
    }
    $noticeLines | ForEach-Object { Write-Host $_ }

    $publishArguments = @('--access', 'public', '--tag', $distTag, '--no-git-checks')
    if (-not [string]::IsNullOrWhiteSpace($Otp)) {
        $publishArguments += @('--otp', $Otp)
    }

    if ($DryRun) {
        Write-Step "Dry-run: pnpm publish $($publishArguments -join ' ') --dry-run"
        Invoke-Checked -Command 'pnpm' -Arguments ($publishArguments + @('--dry-run'))
        Write-Ok 'Dry-run completo. Nada se publico.'
        return
    }

    $answer = Read-Host "Publicar $name@$version en npm? [s/N]"
    if ($answer -notmatch '^[sSyY]$') {
        Stop-Release 'Cancelado.'
    }

    Invoke-Checked -Command 'pnpm' -Arguments (@('publish') + $publishArguments)
    Write-Ok "Publicado: https://www.npmjs.com/package/$name/v/$version"
    Write-Host "Crea el release en GitHub (opcional): gh release create $tag --notes-from-tag"
}
finally {
    Pop-Location
}
