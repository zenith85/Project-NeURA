param([Parameter(Mandatory)][int]$OwnerPid)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$owner = [Diagnostics.Process]::GetProcessById($OwnerPid)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput())
$line = $reader.ReadLineAsync()
$area = [Windows.SystemParameters]::WorkArea
[xml]$markup = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
 Title="NeURA Skill List" WindowStyle="None" ResizeMode="NoResize" AllowsTransparency="True"
 Background="Transparent" Topmost="True" ShowActivated="False" ShowInTaskbar="False"
 FontFamily="Segoe UI" Width="332" Height="1000">
 <Border Background="#101922" CornerRadius="16" BorderBrush="#37505B" BorderThickness="1" Padding="18">
  <DockPanel>
   <StackPanel DockPanel.Dock="Top" Name="Header">
    <DockPanel>
     <Button Name="Dismiss" DockPanel.Dock="Right" Content="&#x2715;" Foreground="#D0E5E8" Background="#233541" BorderThickness="0" Width="28" Height="28" ToolTip="Hide panel"/>
     <TextBlock Name="Section" Text="NeURA   /   LIBRARY" Foreground="#68E4C2" FontWeight="SemiBold" VerticalAlignment="Center" FontSize="11"/>
    </DockPanel>
    <TextBlock Name="TitleText" Text="Skill List" FontWeight="SemiBold" FontSize="25" Foreground="White" Margin="0,8,0,8"/>
    <TextBlock Name="StatusText" Foreground="#92DFD0" TextWrapping="Wrap" Margin="0,0,0,14"/>
   </StackPanel>
   <TextBlock DockPanel.Dock="Bottom" Name="Hint" Text="Say &#x201C;hide the panel&#x201D; to dismiss" Foreground="#99B1BF" Margin="0,12,0,0"/>
   <ScrollViewer Name="Scroll" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
    <StackPanel Name="Rows"/>
   </ScrollViewer>
  </DockPanel>
 </Border>
</Window>
'@
$window = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($markup))
$window.Height = [Math]::Max(640,$area.Height-32)
$window.Left = $area.Right-$window.Width-16
$window.Top = $area.Top+($area.Height-$window.Height)/2
$window.FindName("Dismiss").Add_Click({$window.Close()})
$window.FindName("Header").Add_MouseLeftButtonDown({if ($_.LeftButton -eq "Pressed") {$window.DragMove()}})
$rows = $window.FindName("Rows")
function Add-Label($parent,$text,$color,$size,$weight) {
 $label = [Windows.Controls.TextBlock]::new()
 $label.Text=$text
 $label.TextWrapping="Wrap"
 $label.FontSize=$size
 $label.FontWeight=$weight
 $label.Foreground=$color
 $label.Margin="0,0,0,1"
 [void]$parent.Children.Add($label)
}
function Render-List($data) {
 $rows.Children.Clear()
 $window.FindName("StatusText").Text=$data.status
 $window.FindName("TitleText").Text="Skill List   " + $data.items.Count
 if ($data.translation) {
   $window.Left=$area.Left+16
   $window.Title="NeURA Translation"
   $window.FindName("TitleText").Text="Translation"
   $window.FindName("Section").Text="NeURA   /   OFFLINE"
   $window.FindName("Hint").Text=if ($data.silent) { "Say 'stop translation mode' or press Esc in the terminal" } else { "Say 'stop translation mode' to finish" }
 }
 $group=""
 foreach ($item in $data.items) {
  if ($item.group -ne $group) {
   $group=$item.group
   Add-Label $rows $group "#69DEC2" 11 "SemiBold"
  }
  $box=[Windows.Controls.Border]::new()
  $box.Background="#1B2B37"
  $box.Padding="9,4"
  $box.Margin="0,2,4,3"
  $box.CornerRadius=6
  $stack=[Windows.Controls.StackPanel]::new()
  if ($data.translation) {
    Add-Label $stack $item.name "#92DFD0" 14 "Normal"
    Add-Label $stack $item.description "#F2F8FA" 19 "SemiBold"
  } else {
  Add-Label $stack $item.name "#F2F8FA" 12 "SemiBold"
  if ($item.description) { Add-Label $stack $item.description "#B5C9D5" 11 "Normal" }
  }
  $box.Child=$stack
  [void]$rows.Children.Add($box)
 }
 $window.FindName("Scroll").ScrollToTop()
 [Console]::WriteLine("ready")
}
$timer=[Windows.Threading.DispatcherTimer]::new()
$timer.Interval=[TimeSpan]::FromMilliseconds(120)
$timer.Add_Tick({
 if ($owner.HasExited) { $window.Close(); return }
 while ($script:line.IsCompleted) {
  $value=$script:line.Result
  if ($null -eq $value) { $window.Close(); return }
  Render-List (ConvertFrom-Json -InputObject $value)
  $script:line=$reader.ReadLineAsync()
 }
})
$timer.Start()
[void]$window.ShowDialog()
$timer.Stop()
