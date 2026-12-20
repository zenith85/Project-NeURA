param([Parameter(Mandatory)][int]$OwnerPid)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$owner = [Diagnostics.Process]::GetProcessById($OwnerPid)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput())
$line = $reader.ReadLineAsync()
$area = [Windows.SystemParameters]::WorkArea
$size = [Math]::Min(208, [Math]::Max(120, $area.Width * 0.1))

[xml]$markup = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
 Title="NeURA" WindowStyle="None" ResizeMode="NoResize" AllowsTransparency="True"
 Background="Transparent" Topmost="True" ShowActivated="False" ShowInTaskbar="False"
 WindowStartupLocation="Manual" UseLayoutRounding="True">
 <Window.Resources>
  <Style TargetType="Rectangle" x:Key="eye" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
   <Setter Property="Width" Value="43"/><Setter Property="Height" Value="46"/>
   <Setter Property="RadiusX" Value="13"/><Setter Property="RadiusY" Value="13"/>
   <Setter Property="RenderTransformOrigin" Value=".5,.5"/>
  </Style>
 </Window.Resources>
 <Viewbox>
  <Canvas Width="200" Height="200">
   <Border Width="188" Height="188" Canvas.Left="6" Canvas.Top="2" CornerRadius="44" BorderThickness="1.6" BorderBrush="#658396">
    <Border.Effect><DropShadowEffect BlurRadius="10" ShadowDepth="4" Opacity=".55"/></Border.Effect>
    <Border.Background><LinearGradientBrush StartPoint=".2,0" EndPoint=".7,1">
     <GradientStop Color="#29394A" Offset="0"/><GradientStop Color="#101925" Offset=".45"/><GradientStop Color="#080F18" Offset="1"/>
    </LinearGradientBrush></Border.Background>
    <Border Margin="7" CornerRadius="37" BorderThickness="1.3" BorderBrush="#354859">
     <Border.Background><RadialGradientBrush Center=".5,.46" RadiusX=".68" RadiusY=".64">
      <GradientStop Color="#102837" Offset="0"/><GradientStop Color="#050A14" Offset="1"/>
     </RadialGradientBrush></Border.Background>
    </Border>
   </Border>
   <Path Data="M 37,29 Q 45,23 59,23 L 122,23" Stroke="#30FFFFFF" StrokeThickness="2" StrokeStartLineCap="Round"/>
   <Canvas Name="weather" Canvas.Left="100" Canvas.Top="49" Visibility="Hidden">
    <Canvas.Effect><DropShadowEffect BlurRadius="8" ShadowDepth="0" Opacity=".6" Color="#66F3E4"/></Canvas.Effect>
    <Canvas.Resources>
     <Style TargetType="Path">
      <Setter Property="Stroke" Value="#66F3E4"/>
      <Setter Property="StrokeThickness" Value="4"/>
      <Setter Property="StrokeStartLineCap" Value="Round"/>
      <Setter Property="StrokeEndLineCap" Value="Round"/>
      <Setter Property="StrokeLineJoin" Value="Round"/>
     </Style>
    </Canvas.Resources>
    <Path Name="cloud" Data="M -21,9 C -37,9 -37,-12 -22,-12 C -17,-30 9,-30 14,-13 C 34,-17 38,9 21,9 Z"/>
    <Path Name="rain" Data="M -16,13 l -4,7 M 0,13 l -4,7 M 16,13 l -4,7"/>
    <Path Name="wind" Data="M -32,-6 H 7 C 23,-6 18,-25 7,-18 M -41,2 H 29 C 44,2 42,-15 31,-11 M -23,10 H 11 C 25,10 22,25 12,20"/>
    <Path Name="sun" Data="M -12,0 A 12,12 0 1 0 12,0 A 12,12 0 1 0 -12,0 M 0,-19 V -24 M 0,19 V 24 M -19,0 H -24 M 19,0 H 24 M 13,13 L 17,17 M -13,-13 L -17,-17 M -13,13 L -17,17 M 13,-13 L 17,-17">
     <Path.RenderTransform><RotateTransform/></Path.RenderTransform>
    </Path>
   </Canvas>
   <Canvas Name="gaze" Width="200" Height="180">
    <Rectangle Name="leftEye" Style="{StaticResource eye}" Canvas.Left="43" Canvas.Top="63"/>
    <Rectangle Name="rightEye" Style="{StaticResource eye}" Canvas.Left="114" Canvas.Top="63"/>
    <Path Name="smile" Data="M 88,128 Q 100,139 112,128" StrokeThickness="5" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
   </Canvas>
   <TextBlock Name="stage" Canvas.Left="18" Canvas.Top="150" Width="164" FontSize="14" FontFamily="Segoe UI" FontWeight="Bold" TextAlignment="Center" Visibility="Hidden"/>
   <Canvas Name="meter" Canvas.Left="76" Canvas.Top="135"/>
  </Canvas>
 </Viewbox>
</Window>
'@
$window = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($markup))
$window.Width = $window.Height = $size
$window.Top = $area.Top
$window.Left = $area.Left + ($area.Width - $size) / 2
$window.Add_MouseLeftButtonDown({ $window.DragMove() })
$eyes = @($window.FindName('leftEye'),$window.FindName('rightEye'))
$gaze = $window.FindName('gaze')
$smile = $window.FindName('smile')
$meter = $window.FindName('meter')
$weather = $window.FindName('weather')
$symbols = @{}
foreach ($name in 'cloud','rain','wind','sun') { $symbols[$name] = $window.FindName($name) }
$weatherUntil = 0
$bars = foreach ($i in 0..6) {
    $bar = [Windows.Shapes.Rectangle]::new()
    $bar.Width = 5
    $bar.RadiusX = $bar.RadiusY = 2.5
    [Windows.Controls.Canvas]::SetLeft($bar, $i * 7)
    [void]$meter.Children.Add($bar)
    $bar
}
foreach ($eye in $eyes) {
    $eye.RenderTransform = [Windows.Media.RotateTransform]::new()
    $eye.Effect = [Windows.Media.Effects.DropShadowEffect]::new()
    $eye.Effect.ShadowDepth = 0
    $eye.Effect.BlurRadius = 21
    $eye.Effect.Opacity = .55
}
$stage = $window.FindName('stage')
$stages = @{ coding='CODING'; testing='TESTING'; installing='INSTALLING' }
$palette = @{ coding='#FFC76B'; testing='#77C8FF'; installing='#85FFB4'; idle='#66F3E4'; listening='#55DFFF'; thinking='#BAA0FF'; speaking='#64F6DC'; happy='#87FFC1'; curious='#7DD5FF'; concerned='#FFB881' }
$clock = [Diagnostics.Stopwatch]::StartNew()
$state = ''
$nextBlink = 2.8
function Set-FaceState([string]$value) {
    if ($symbols.ContainsKey($value)) {
        $script:weatherUntil = $clock.Elapsed.TotalSeconds + 9
        foreach ($name in $symbols.Keys) {
            $symbols[$name].Opacity = [int]($name -eq $value -or ($name -eq 'cloud' -and $value -eq 'rain'))
        }
        $weather.Visibility = 'Visible'
        $value = 'idle'
        $script:state = ''
    }
    if (!$palette.ContainsKey($value) -or $script:state -eq $value) { return }
    $script:state = $value
    $busy = $stages.ContainsKey($value)
    if ($busy) {
        $script:weatherUntil = 0
        $weather.Visibility = 'Hidden'
        $stage.Text = $stages[$value]
        $stage.Visibility = 'Visible'
    } else { $stage.Visibility = 'Hidden' }
    $color = if ($weatherUntil) { $palette.idle } else { $palette[$value] }
    $brush = [Windows.Media.BrushConverter]::new().ConvertFromString($color)
    foreach ($eye in $eyes) {
        $eye.Fill = $brush
        $eye.Effect.Color = $brush.Color
    }
    $stage.Foreground = $brush
    $smile.Stroke = $brush
    foreach ($bar in $bars) { $bar.Fill = $brush }
    $talk = $value -in 'speaking','happy','curious','concerned'
    $meter.Opacity = [int]($busy -or $talk -or $value -eq 'thinking')
    $smile.Opacity = [int](!$busy -and !$talk -and $value -ne 'thinking')
}
function Update-Face {
    $t = $clock.Elapsed.TotalSeconds
    $blink = 1
    if ($t -ge $script:nextBlink) {
        $blink = [Math]::Max(.12,[Math]::Abs(($t - $script:nextBlink) * 11 - 1))
        if ($blink -ge 1) { $script:nextBlink = $t + (Get-Random -Minimum 24 -Maximum 59)/10; $blink = 1 }
    }
    $dy = 2*[Math]::Sin($t*2)
    $dx = 0
    if ($stages.ContainsKey($state) -or $state -eq 'thinking') { $dx = 9*[Math]::Sin($t*2); $dy = -8 }
    if ($state -eq 'happy') { $dy = -5 + 3*[Math]::Sin($t*9) }
    if ($weatherUntil -and $t -ge $weatherUntil) {
        $script:weatherUntil = 0
        $weather.Visibility = 'Hidden'
        $restore = $state
        $script:state = ''
        Set-FaceState $restore
    }
    if ($weatherUntil) {
        $dy = 24 + 1.5*[Math]::Sin($t*2)
        $dx = 0
        $symbols.sun.RenderTransform.Angle = ($t*24)%360
        [Windows.Controls.Canvas]::SetLeft($symbols.wind, 10*[Math]::Sin($t*3))
        [Windows.Controls.Canvas]::SetLeft($weather, 100 + 5*[Math]::Sin($t*1.6))
        [Windows.Controls.Canvas]::SetTop($symbols.rain, ($t*15)%7)
    }
    [Windows.Controls.Canvas]::SetTop($meter, $(if ($weatherUntil) { 155 } else { 135 }))
    [Windows.Controls.Canvas]::SetLeft($gaze, $dx)
    [Windows.Controls.Canvas]::SetTop($gaze, $dy)
    for ($i=0; $i -lt 2; $i++) {
        $eye = $eyes[$i]
        $side = 2*$i-1
        $h = 44
        $angle = 0
        $lift = 0
        switch ($state) {
            'listening' { $h = 51 }
            'thinking' { $h = 33 + $side*5 }
            'happy' { $h = 28 + 4*[Math]::Sin($t*8); $angle = -$side*9 }
            'curious' { $h = 45 + $side*8; $lift = -5*$side }
            'concerned' { $angle = $side*16; $h = 35; $lift = 5 }
            'speaking' { $h += 3*[Math]::Sin($t*7) }
        }
        if ($weatherUntil) { $h *= .78 }
        $eye.Height = $h*$blink
        $eye.RenderTransform.Angle = $angle
        [Windows.Controls.Canvas]::SetTop($eye, 86 + $lift - $eye.Height/2)
    }
    if ($meter.Opacity) {
        for ($i=0; $i -lt 7; $i++) {
            $v = [Math]::Abs([Math]::Sin($t*8 + $i*1.2))
            $h = 5 + (18-4*[Math]::Abs($i-3))*$v
            if ($stages.ContainsKey($state) -or $state -eq 'thinking') { $h = 5; $bars[$i].Opacity = .25 + .75*[Math]::Max(0,[Math]::Cos($t*5-$i)) }
            else { $bars[$i].Opacity = 1 }
            $bars[$i].Height = $h
            [Windows.Controls.Canvas]::SetTop($bars[$i], -$h/2)
        }
    }
}
Set-FaceState idle
Update-Face
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(40)
$timer.Add_Tick({
    if ($owner.HasExited) { $window.Close(); return }
    while ($script:line.IsCompleted) {
        $value = $script:line.Result
        if ($null -eq $value) { $window.Close(); return }
        Set-FaceState $value
        $script:line = $reader.ReadLineAsync()
    }
    Update-Face
})
$timer.Start()
[void]$window.ShowDialog()
$timer.Stop()
