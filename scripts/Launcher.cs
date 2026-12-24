using System;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Net;
using System.IO;
using System.Text.RegularExpressions;

static class Launcher {
    static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    static readonly Regex Url = new Regex(@"http://127\.0\.0\.1:\d{1,5}\?token=[a-f0-9]{24}\b");
    static Process Start(string directory) {
        var node = Path.Combine(Home, @"runtime\node.exe");
        var file = Path.Combine(Home, @"bin\launch.mjs");
        if (!File.Exists(node) || !File.Exists(file)) throw new FileNotFoundException("请先完整解压便携包，保留 runtime 和 bin 目录。");
        var args = new ProcessStartInfo(node, "\"" + file + "\" --port 0 --token --no-open");
        args.WorkingDirectory = Home;
        args.CreateNoWindow = true;
        args.UseShellExecute = false;
        args.RedirectStandardOutput = true;
        args.RedirectStandardError = true;
        args.EnvironmentVariables["PROJECT_DIR"] = directory;
        args.EnvironmentVariables.Remove("UNDERSTAND_ACCESS_TOKEN");
        args.EnvironmentVariables.Remove("NODE_OPTIONS");
        args.EnvironmentVariables.Remove("NODE_PATH");
        args.EnvironmentVariables["PATH"] = Path.GetDirectoryName(node) + ";" + Environment.GetEnvironmentVariable("PATH");
        return Process.Start(args);
    }
    static void Stop(Process child) {
        if (child == null) return;
        try { if (!child.HasExited) { child.Kill(); child.WaitForExit(4000); } }
        catch (InvalidOperationException) {}
    }
    static int Check(string folder) {
        using(var child = Start(folder)) {
            try {
                var read = child.StandardOutput.ReadLineAsync();
                while (read.Wait(25000) && read.Result != null) {
                    Match found = Url.Match(read.Result);
                    if (found.Success) {
                        var uri = new Uri(found.Value);
                        using(var web = new WebClient()) {
                            web.Proxy = null;
                            web.Headers["x-understand-token"] = uri.Query.Substring(7);
                            var json = web.DownloadString(uri.GetLeftPart(UriPartial.Authority) + "/api/status");
                            return json.Contains("projectRoot") ? 0 : 3;
                        }
                    }
                    read=child.StandardOutput.ReadLineAsync();
                }
                return 2;
            } finally {Stop(child);}
        }
    }
    [STAThread]
    static int Main(string[] args) {
        bool check = args.Length==2 && args[0]=="--smoke";
        try {
            Application.EnableVisualStyles();
            string folder = args.Length==0?"":args[args.Length-1];
            if (folder=="" && !check) {
                using(var picker=new FolderBrowserDialog()) {
                    picker.ShowNewFolderButton=false;
                    picker.Description="选择要用 Understand-IDE 打开的本机项目";
                    if(picker.ShowDialog()!=DialogResult.OK)return 0;
                    folder=picker.SelectedPath;
                }
            }
            if(!Directory.Exists(folder))throw new IOException("找不到所选项目目录。");
            folder=Path.GetFullPath(folder);
            if(check)return Check(folder);
            using(var form=new Form()) {
                form.Text="Understand-IDE";
                form.ClientSize=new Size(478,185);
                form.Font=new Font("Microsoft YaHei UI",10);
                form.BackColor=Color.FromArgb(12,13,18);
                form.ForeColor=Color.WhiteSmoke;
                form.StartPosition=FormStartPosition.CenterScreen;
                form.FormBorderStyle=FormBorderStyle.FixedDialog;
                form.MaximizeBox=false;
                var title=new Label{Text="正在打开本地项目…",Left=22,Top=22,Width=435,Height=30};
                var info=new Label{Text=folder,Left=22,Top=56,Width=435,Height=45,AutoEllipsis=true,ForeColor=Color.LightSteelBlue};
                var open=new Button{Text="打开工作台",Left=22,Top=120,Width=146,Height=38,Enabled=false,FlatStyle=FlatStyle.Flat,ForeColor=Color.LightSkyBlue};
                var stop=new Button{Text="停止并退出",Left=315,Top=120,Width=140,Height=38,FlatStyle=FlatStyle.Flat};
                form.Controls.AddRange(new Control[]{title,info,open,stop});
                Process child=null;
                string address=null;
                open.Click+=(s,e)=>Process.Start(new ProcessStartInfo(address){UseShellExecute=true});
                stop.Click+=(s,e)=>form.Close();
                form.FormClosing+=(s,e)=>{
                    if(child!=null && !child.HasExited && MessageBox.Show("停止服务会中断当前终端和任务。确认退出？","Understand-IDE",MessageBoxButtons.YesNo)!=DialogResult.Yes)e.Cancel=true;
                };
                form.Shown+=(s,e)=>{
                    child=Start(folder);
                    child.SynchronizingObject=form;
                    child.OutputDataReceived+=(o,a)=>{
                        Match found=Url.Match(a.Data??"");
                        if(!found.Success || address!=null)return;
                        address=found.Value;
                        title.Text="工作台运行中 · 请保留此窗口";
                        open.Enabled=true;
                        open.PerformClick();
                    };
                    child.ErrorDataReceived+=(o,a)=>{if(!String.IsNullOrWhiteSpace(a.Data)&&address==null)info.Text=a.Data;};
                    child.Exited+=(o,a)=>{title.Text="服务已停止，请检查目录权限或已打开的工作台";open.Enabled=false;};
                    child.EnableRaisingEvents=true;
                    child.BeginOutputReadLine();child.BeginErrorReadLine();
                };
                try { Application.Run(form); }
                finally {Stop(child);if(child!=null)child.Dispose();}
            }
            return 0;
        } catch(Exception e){
            if(!check)MessageBox.Show(e.Message,"Understand-IDE");
            return 1;
        }
    }
}
