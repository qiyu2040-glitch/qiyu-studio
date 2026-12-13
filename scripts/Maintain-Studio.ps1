#Requires -Version 5.1
param(
    [ValidateSet('install','update','repair','rollback','gallery','expressions','check')][string]$Action='install',
    [string]$Root=(Split-Path -Parent $PSScriptRoot),
    [switch]$PickFolder,
    [switch]$NoWindow
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem
if ($PickFolder) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog=New-Object Windows.Forms.FolderBrowserDialog
    $dialog.Description='请选择旧工作台根目录，里面应有启动工作台.cmd。新装请选择空文件夹。'
    if ($dialog.ShowDialog() -ne 'OK') {exit 0}
    $Root=$dialog.SelectedPath
}
$root=(Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
if ($root.Length -lt 4){throw '请选择安装文件夹，不能安装在磁盘根目录。'}
$interrupted=Test-Path -LiteralPath "$root/.qiyu-maintenance/pending.json"
$project=Join-Path $root 'package.json'
$prior=''
if($interrupted){$prior='恢复'}elseif(Test-Path -LiteralPath $project){
    $info=Get-Content -LiteralPath $project -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($info.name -notin @('qiyu-studio','libtv-h3-studio') -or !(Test-Path -LiteralPath (Join-Path $root 'server/src/index.js'))) {throw '请选择弃淤画布根目录。'}
    $prior=$info.version
} elseif ((Get-ChildItem -LiteralPath $root -Force | Where-Object Name -NotIn @('.qiyu-maintenance','.qiyu-backups') | Measure-Object).Count -gt 0) {throw '新装请使用空目录，升级请选择原工作台目录。'}
$work=Join-Path $root '.qiyu-maintenance'
$back=Join-Path $root '.qiyu-backups'
$state=Join-Path $work 'status.json'
$marker=Join-Path $work 'pending.json'
$id=[DateTime]::Now.ToString('yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6)
$stage=Join-Path $work $id
$backup=Join-Path $back $id
$api='https://api.github.com/repos/qiyu2040-glitch/qiyu-studio/releases/latest'
$port=3090
if(Test-Path -LiteralPath "$root/.env"){
    foreach($line in [IO.File]::ReadAllLines("$root/.env")){
        if($line -match '^\s*PORT\s*=\s*["'']?(\d+)'){ $port=[int]$Matches[1];break }
    }
}
if($env:PORT){$port=[int]$env:PORT}
$local="http://127.0.0.1:$port"
function Ensure-Directory([string]$p){[IO.Directory]::CreateDirectory($p)|Out-Null}
function Write-QiyuJson($file,$value){
    $raw=ConvertTo-Json -InputObject $value -Depth 8 -Compress
    [IO.File]::WriteAllText("$file.tmp",$raw,(New-Object Text.UTF8Encoding($false)))
    if([IO.File]::Exists($file)){[IO.File]::Replace("$file.tmp",$file,"$file.old")}else{[IO.File]::Move("$file.tmp",$file)}
}
function Report([string]$msg,[string]$phase='busy',[int]$pct=0){
    Write-Host $msg
    $owner=if($env:QIYU_SUPERVISOR){[int]$env:QIYU_SUPERVISOR}else{$PID}
    Write-QiyuJson $state @{action=$Action;message=$msg;phase=$phase;percent=$pct;id=$id;pid=$owner;latest=$script:latest}
}
function Assert-Free([long]$bytes){
    $disk=New-Object IO.DriveInfo([IO.Path]::GetPathRoot($root))
    if($disk.AvailableFreeSpace -lt $bytes){throw '磁盘空间不足。请至少预留 4 GB 并为项目备份留出空间。'}
}
function Get-Release {
    $data=Invoke-RestMethod -Uri $api -UseBasicParsing -TimeoutSec 25 -Headers @{'User-Agent'='Qiyu-Studio'}
    if($data.draft -or $data.prerelease -or $data.tag_name -notmatch '^v(\d+\.\d+\.\d+)$'){throw '未找到可用的稳定版。'}
    $script:latest=$Matches[1]
    return $data
}
function Get-Verified($release,[string]$name){
    $item=@($release.assets|Where-Object {$_.name -ceq $name})
    if($item.Count -ne 1 -or $item[0].digest -notmatch '^sha256:([0-9a-f]{64})$'){throw "发布文件缺少校验值：$name"}
    $hash=$Matches[1]
    $uri="https://github.com/qiyu2040-glitch/qiyu-studio/releases/download/$($release.tag_name)/$name"
    if ($item[0].browser_download_url -cne $uri) {throw '下载地址不匹配。'}
    $len=[long]$item[0].size
    $cache=Join-Path $work "$hash.zip"
    if([IO.File]::Exists($cache) -and (Get-FileHash -LiteralPath $cache).Hash -eq $hash){return $cache}
    $part="$cache.part"
    for($attempt=1;$attempt -le 3;$attempt++){
        try {
            $offset=0
            if([IO.File]::Exists($part)){$offset=(Get-Item -LiteralPath $part).Length}
            if($offset -ge $len){$offset=0}
            $req=[Net.HttpWebRequest]::Create($uri)
            $req.UserAgent='Qiyu-Studio'
            $req.Timeout=45000
            $req.ReadWriteTimeout=60000
            if($offset){$req.AddRange([long]$offset)}
            $res=$req.GetResponse()
            try{
                if($res.ResponseUri.Scheme -ne 'https'){throw '需要 HTTPS。'}
                if([int]$res.StatusCode -eq 200){$offset=0}
                elseif([int]$res.StatusCode -ne 206 -or $res.Headers['Content-Range'] -notlike "bytes $offset-*"){throw '分段响应不正确。'}
                $mode=if($offset){[IO.FileMode]::Append}else{[IO.FileMode]::Create}
                $output=[IO.File]::Open($part,$mode,[IO.FileAccess]::Write)
                try{
                    $buf=New-Object byte[] 262144
                    $stream=$res.GetResponseStream()
                    $last=-1
                    while(($n=$stream.Read($buf,0,$buf.Length)) -gt 0){
                        $output.Write($buf,0,$n)
                        $pct=[int][Math]::Floor(100*$output.Length/$len)
                        if($pct -ne $last){Report "下载 $name · $pct%" 'busy' $pct;$last=$pct}
                    }
                }finally{$output.Dispose()}
            }finally{$res.Dispose()}
            if((Get-Item -LiteralPath $part).Length -ne $len -or (Get-FileHash -LiteralPath $part).Hash -ne $hash){throw '文件校验未通过。'}
            if([IO.File]::Exists($cache)){[IO.File]::Replace($part,$cache,"$cache.old")}else{[IO.File]::Move($part,$cache)}
            return $cache
        }catch{if($attempt -eq 3){throw};Start-Sleep -Seconds 2}
    }
}
function Port-Busy{
    $client=New-Object Net.Sockets.TcpClient
    try{$client.Connect('127.0.0.1',$port);return $true}catch{return $false}finally{$client.Dispose()}
}
function Wait-Idle{
    if(!(Port-Busy)){return}
    if(!$env:QIYU_UPDATE_ID){throw "端口 $port 正在使用，请保存并关闭旧工作台后台后重新运行。"}
    $health=Invoke-RestMethod -Uri "$local/api/health" -UseBasicParsing -TimeoutSec 4
    if ($health.studioRoot -ne $root -or $health.service -ne 'Qiyu Studio Server'){throw '端口属于其他安装，未执行切换。'}
    try{Invoke-RestMethod -Uri "$local/api/maintenance/stop" -Method Post -Headers @{'X-Qiyu-Update'=$env:QIYU_UPDATE_ID} -UseBasicParsing -TimeoutSec 12|Out-Null}
    catch{throw '还有任务或编辑未完成，请先保存并等待队列空闲再重试。'}
    for($k=0;$k -lt 30;$k++){
        Start-Sleep -Milliseconds 350
        if(!(Port-Busy)){Start-Sleep -Milliseconds 600;return}
    }
    throw '后台尚未退出，未替换文件。'
}
function Assert-Safe([string]$rel){
    if($rel -notmatch '^(?:runtime(?:/|$)|web/(?:dist(?:/|$)|src/|public/|[^/]+$)|server/(?:node_modules$|src/|scripts/|package(?:-lock)?\.json$)|scripts/|workflows/|skills/|assets/qiyu-studio[^/]*\.ico$|config/extra_model_paths\.example\.yaml$|docs/UPGRADE\.md$|[^/]+\.cmd$|(?:Start-Studio(?:-App)?|Stop-Studio)\.ps1$|package\.json$|\.env\.example$|README\.md$|LICENSE$|DEV_NOTES\.md$|\.gitignore$|\.gitattributes$)' -or $rel -match '[:\\]|\.\.|^web/\.env'){throw "拒绝替换非程序文件 $rel"}
    $file=[IO.Path]::GetFullPath((Join-Path $root $rel))
    while($file -ne $root){
        if((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){throw "跳过链接目录，请使用普通目录安装：$rel"}
        $file=Split-Path -Parent $file
    }
}
function Move-Program($from,$to){
    Ensure-Directory (Split-Path -Parent $to)
    for($attempt=0;$attempt -lt 8;$attempt++){
        try{
            if([IO.Directory]::Exists($from)){[IO.Directory]::Move($from,$to)}else{[IO.File]::Move($from,$to)}
            return
        }catch{if($attempt -eq 7){throw};Start-Sleep -Milliseconds 500}
    }
}

function Restore-Previous($log){
    if($log.id -notmatch '^\d{8}-\d{6}-[0-9a-f]{6}$'){throw '备份编号无效。'}
    $dir=Join-Path $back $log.id
    $discard=Join-Path $stage 'replaced'
    $entries=@($log.files)
    [Array]::Reverse($entries)
    foreach($entry in $entries){
        $rel=$entry.file
        Assert-Safe $rel
        $dst=Join-Path $root $rel
        $old=Join-Path "$dir/program" $rel
        if(Test-Path -LiteralPath $old){
            if(Test-Path -LiteralPath $dst){Move-Program $dst (Join-Path $discard $rel)}
            Move-Program $old $dst
        }elseif(!$entry.existed -and (Test-Path -LiteralPath $dst)){
            Move-Program $dst (Join-Path $discard $rel)
        }
    }
}
function Backup-Settings {
    foreach($rel in @('.env','config/extra_model_paths.yaml')){
        if(Test-Path -LiteralPath "$root/$rel" -PathType Leaf){
            $to=Join-Path "$backup/configuration" $rel
            Ensure-Directory (Split-Path -Parent $to)
            [IO.File]::Copy("$root/$rel",$to)
        }
    }
    foreach($source in @('server/data','data','config','skills','workflows')){
        if(!(Test-Path -LiteralPath "$root/$source" -PathType Container)){continue}
        $dirs=New-Object Collections.Stack
        $item=Get-Item -LiteralPath "$root/$source"
        if($item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){continue}
        $dirs.Push($item)
        while($dirs.Count){
            foreach($entry in (Get-ChildItem -LiteralPath ($dirs.Pop().FullName) -Force)){
                if($entry.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){continue}
                if($entry.PSIsContainer){
                    if($entry.Name -notin @('media','exports','cache','logs','_quarantine','app_profile','autosaves','node_modules')){$dirs.Push($entry)}
                }elseif($entry.Extension -in @('.json','.yaml','.yml','.db','.sqlite')){
                    $to=Join-Path "$backup/configuration" $entry.FullName.Substring($root.Length+1)
                    Ensure-Directory (Split-Path -Parent $to)
                    if(![IO.File]::Exists($to)){[IO.File]::Copy($entry.FullName,$to)}
                }
            }
        }
    }
}
function Test-Boot([string]$expected){
    $exe=Join-Path $root 'runtime/node.exe'
    $env:QIYU_AUTO_COMFY=if($NoWindow){'0'}else{'1'}
    $env:QIYU_UPDATE_ID=$null
    $env:PORT=[string]$port
    $process=Start-Process -FilePath $exe -WorkingDirectory "$root/server" -ArgumentList 'src/index.js' -WindowStyle Hidden -RedirectStandardOutput "$stage/studio.log" -RedirectStandardError "$stage/studio_err.log" -PassThru
    for($n=0;$n -lt 35;$n++){
        Start-Sleep -Milliseconds 450
        if($process.HasExited){break}
        try{
            $h=Invoke-RestMethod -Uri "$local/api/health" -UseBasicParsing -TimeoutSec 2
            if($h.ok -and $h.studioRoot -eq $root -and $h.releaseVersion -eq $expected){
                $page=Invoke-WebRequest -Uri "$local/" -UseBasicParsing -TimeoutSec 3
                if($page.StatusCode -eq 200 -and $page.Content -match '/assets/'){return}
            }
        }catch{}
    }
    if(!$process.HasExited){$process.Kill();$process.WaitForExit(5000)|Out-Null}
    throw '新版工作台未通过启动检查。'
}
Ensure-Directory $work
try{$lock=[IO.File]::Open("$work/busy.lock",'OpenOrCreate','ReadWrite','None')}catch{throw '已有维护任务正在运行。'}
try{
    $script:latest=''
    Ensure-Directory $stage
    if(Test-Path -LiteralPath $marker){
        Wait-Idle
        Restore-Previous (Get-Content -LiteralPath $marker -Encoding UTF8 -Raw|ConvertFrom-Json)
        [IO.File]::Move($marker,"$stage/interrupted.json")
        Report '已恢复上次意外中断前的程序版本。请重新启动。' 'rolledback'
        return
    }
    if($Action -eq 'rollback'){
        $last=Join-Path $work 'last.json'
        if(!(Test-Path -LiteralPath $last)){throw '没有可用的上一版程序。'}
        $journal=Get-Content -LiteralPath $last -Raw -Encoding UTF8|ConvertFrom-Json
        Wait-Idle
        [IO.File]::Move($last,$marker)
        Restore-Previous $journal
        [IO.File]::Move($marker,"$stage/restored.json")
        Report '已恢复上一版程序，保留当前数据和配置。请重新启动。' 'rolledback'
        return
    }
    Report '正在检查 GitHub 稳定版…'
    $release=Get-Release
    if($Action -eq 'check'){
        Report "当前 $prior · 最新 $latest" 'done'
        return
    }
    if($prior -and $Action -in @('install','update','repair')){
        if([version]$prior -gt [version]$latest){throw '当前版本更高，不会自动降级。'}
        if(($Action -eq 'update') -and ([version]$prior -eq [version]$latest) -and (Test-Path -LiteralPath "$root/runtime/release.json")){
            Report "已是最新版本 $latest" 'done';return
        }
    }
    if($Action -in @('gallery','expressions')){
        $isGallery=$Action -eq 'gallery'
        Assert-Free $(if($isGallery){3GB}else{200MB})
        $name=if($isGallery){'Qiyu-Gallery.zip'}else{'Qiyu-Expr-Pack.zip'}
        $pack=Get-Verified $release $name
        $where=Join-Path $root 'assets'
        Ensure-Directory $where
        $leaf=if($isGallery){'gallery'}else{$name}
        $ready=Join-Path $stage $leaf
        if($isGallery){
            Report '正在安装并检查参考图库…'
            [IO.Compression.ZipFile]::ExtractToDirectory($pack,$ready)
            if(!(Test-Path -LiteralPath "$ready/index.json")){throw '图库索引缺失。'}
        }else{[IO.File]::Copy($pack,$ready)}
        $dst=Join-Path $where $leaf
        $saved=Join-Path $backup $leaf
        if(Test-Path -LiteralPath $dst){Move-Program $dst $saved}
        try{Move-Program $ready $dst}catch{if(Test-Path -LiteralPath $saved){Move-Program $saved $dst};throw}
        Report '素材安装完成，已保留个人素材。' 'done' 100
        return
    }
    $full=($Action -eq 'install') -and (!(Test-Path -LiteralPath "$root/assets/gallery/index.json") -or !(Test-Path -LiteralPath "$root/assets/Qiyu-Expr-Pack.zip"))
    if($full){
        Assert-Free 5GB
        $pkg=Get-Verified $release "Qiyu-Studio-v$latest-Win-x64-Full.zip"
    }else{
        Assert-Free 3GB
        $pkg=Get-Verified $release 'Qiyu-Studio-Windows.zip'
    }
    Report '校验通过，正在准备新版程序…'
    $new=Join-Path $stage 'app'
    [IO.Compression.ZipFile]::ExtractToDirectory($pkg,$new)
    $version=(Get-Content -LiteralPath "$new/package.json" -Raw -Encoding UTF8|ConvertFrom-Json).version
    if($version -ne $latest){throw '版本不一致。'}
    & "$new/scripts/Initialize-Studio.ps1"
    & "$new/runtime/python/python.exe" -B -c 'import docx,openpyxl,pypdf,reportlab,xlrd'
    if($LASTEXITCODE){throw '文档组件未通过检查。'}
    foreach($tool in @('ffmpeg','ffprobe')){
        & "$new/runtime/ffmpeg/bin/$tool.exe" -version |Out-Null
        if($LASTEXITCODE){throw "$tool 未通过检查。"}
    }
    if($full){
        if(!(Test-Path -LiteralPath "$new/assets/gallery/index.json") -or !(Test-Path -LiteralPath "$new/assets/Qiyu-Expr-Pack.zip")){throw '完整包缺少素材。'}
        Ensure-Directory "$root/assets"
        foreach($asset in @('gallery','Qiyu-Expr-Pack.zip')){
            if(!(Test-Path -LiteralPath "$root/assets/$asset")){Move-Program "$new/assets/$asset" "$root/assets/$asset"}
            else{Move-Program "$new/assets/$asset" "$stage/$asset"}
        }
    }
    $plan=@('web/dist','server/node_modules')
    foreach($part in Get-ChildItem -LiteralPath "$new/runtime" -Force){$plan+='runtime/'+$part.Name}
    foreach($file in [IO.Directory]::EnumerateFiles($new,'*',[IO.SearchOption]::AllDirectories)){
        $rel=$file.Substring($new.Length+1).Replace('\','/')
        if($rel -match '^(runtime|web/dist|server/node_modules)/'){continue}
        if($rel -match '^(workflows/|skills/|\.gitignore$|\.gitattributes$)' -and (Test-Path -LiteralPath "$root/$rel")){continue}
        $plan+=$rel
    }
    $entries=@(foreach($rel in $plan){Assert-Safe $rel;@{file=$rel;existed=(Test-Path -LiteralPath "$root/$rel")}})
    $journal=@{id=$id;from=$prior;to=$latest;files=$entries}
    Report '正在核对队列并备份旧程序、项目索引和配置…'
    Wait-Idle
    Ensure-Directory $backup
    Backup-Settings
    Write-QiyuJson "$backup/manifest.json" $journal
    Write-QiyuJson $marker $journal
    try{
        foreach($rel in $plan){
            if(Test-Path -LiteralPath "$root/$rel"){Move-Program "$root/$rel" "$backup/program/$rel"}
            Move-Program "$new/$rel" "$root/$rel"
        }
        Report '正在验证新版本启动…'
        Test-Boot $latest
    }catch{
        $reason=$_.Exception.Message
        Restore-Previous $journal
        [IO.File]::Move($marker,"$stage/failed.json")
        if($prior){Report "新版未能启动，已回滚至 $prior。请重新启动。$reason" 'rolledback'}
        else{Report "未能完成安装，已撤回程序文件。$reason" 'error'}
        exit 1
    }
    [IO.File]::Move($marker,"$stage/success.json")
    if($prior){Write-QiyuJson "$work/last.json" $journal}
    Report "弃淤画布 $latest 已就绪" 'done' 100
    if(!$NoWindow){Start-Process $local}
} catch{
    Report $_.Exception.Message 'error'
    throw
}finally{$lock.Dispose()}
