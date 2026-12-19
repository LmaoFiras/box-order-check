using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Pure Pack Boxes")]
[assembly: AssemblyProduct("Pure Pack Boxes Order Control")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Launcher
{
    [STAThread]
    private static void Main()
    {
        bool created;
        using (var mutex = new Mutex(true, @"Local\PurePackBoxesDesktopLauncher", out created))
        {
            if (!created)
            {
                MessageBox.Show("Pure Pack Boxes is already running. Use its launcher window to open the workspace.", "Pure Pack Boxes");
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new WorkspaceWindow());
        }
    }
}

internal sealed class WorkspaceWindow : Form
{
    private readonly Label status = new Label();
    private readonly Label tokenLabel = new Label();
    private readonly Button open = new Button();
    private readonly Button copy = new Button();
    private Process server;
    private string token;
    private string address;
    private string lastError = "";
    private bool closing;

    internal WorkspaceWindow()
    {
        Text = "Pure Pack Boxes";
        Width = 510;
        Height = 255;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        var title = new Label { Text = "Pure Pack Boxes", Left = 20, Top = 18, Width = 450, Height = 27,
            Font = new System.Drawing.Font("Segoe UI", 15, System.Drawing.FontStyle.Bold) };
        status.SetBounds(21, 54, 450, 40);
        status.Text = "Preparing your workspace...";
        tokenLabel.SetBounds(21, 97, 450, 38);
        tokenLabel.Text = "";
        open.SetBounds(21, 146, 165, 33);
        open.Text = "Open workspace";
        open.Enabled = false;
        open.Click += delegate { OpenBrowser(); };
        copy.SetBounds(196, 146, 150, 33);
        copy.Text = "Copy setup token";
        copy.Visible = false;
        copy.Click += delegate {
            try { Clipboard.SetText(token); status.Text = "Setup token copied. Paste it into the first-admin form."; }
            catch { MessageBox.Show("Could not copy the token. Try again.", Text); }
        };
        var stop = new Button { Text = "Close", Left = 362, Top = 146, Width = 100, Height = 33 };
        stop.Click += delegate { Close(); };
        var hint = new Label { Text = "Keep this window open while using the workspace.", Left = 21, Top = 187, Width = 450, Height = 22 };
        Controls.AddRange(new Control[] { title, status, tokenLabel, open, copy, stop, hint });
        Shown += async delegate { await StartWorkspace(); };
        FormClosing += delegate {
            closing = true;
            try { if (server != null && !server.HasExited) server.Kill(); } catch { }
            if (server != null) server.Dispose();
        };
    }

    private static string InstallPayload(string root)
    {
        string buildId;
        using (Stream id = Assembly.GetExecutingAssembly().GetManifestResourceStream("PurePackBuildId"))
        using (var reader = new StreamReader(id)) buildId = reader.ReadToEnd().Trim();
        if (buildId.Length != 24 || !System.Text.RegularExpressions.Regex.IsMatch(buildId, "^[a-f0-9]+$"))
            throw new InvalidDataException("Invalid package identifier.");
        string destination = Path.Combine(root, buildId);
        if (File.Exists(Path.Combine(destination, ".complete"))) return destination;
        Directory.CreateDirectory(root);
        string staging = Path.Combine(root, "stage-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            string prefix = Path.GetFullPath(staging) + Path.DirectorySeparatorChar;
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("PurePackPayload"))
            using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string target = Path.GetFullPath(Path.Combine(staging, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                    if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid package path.");
                    if (entry.FullName.EndsWith("/")) { Directory.CreateDirectory(target); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (Stream input = entry.Open())
                    using (FileStream output = File.Create(target)) input.CopyTo(output);
                }
            }
            File.WriteAllText(Path.Combine(staging, ".complete"), buildId);
            if (Directory.Exists(destination))
            {
                throw new IOException("An incomplete application folder already exists: " + destination);
            }
            Directory.Move(staging, destination);
            return destination;
        }
        finally { if (Directory.Exists(staging)) Directory.Delete(staging, true); }
    }

    private static int AvailablePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    private static string NewToken()
    {
        byte[] bytes = new byte[24];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
        return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
    }

    private async Task StartWorkspace()
    {
        try
        {
            string appRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PurePackBoxes", "app");
            string app = await Task.Run(() => InstallPayload(appRoot));
            if (closing) return;
            string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PurePackBoxes", "data");
            Directory.CreateDirectory(data);
            bool first = !File.Exists(Path.Combine(data, "team.json"));
            token = NewToken();
            int port = AvailablePort();
            address = "http://127.0.0.1:" + port;
            var info = new ProcessStartInfo {
                FileName = Path.Combine(app, "node.exe"), Arguments = "server/index.mjs", WorkingDirectory = app,
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            info.EnvironmentVariables["NODE_ENV"] = "production";
            info.EnvironmentVariables["HOST"] = "127.0.0.1";
            info.EnvironmentVariables["PORT"] = port.ToString();
            info.EnvironmentVariables["BOXLINE_DATA_DIR"] = data;
            info.EnvironmentVariables["BOXLINE_SETUP_TOKEN"] = token;
            info.EnvironmentVariables["BOXLINE_COOKIE_SECURE"] = "0";
            info.EnvironmentVariables["OPENAI_API_KEY"] = "";
            info.EnvironmentVariables["BOXLINE_AI_ENABLED"] = "0";
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            server = new Process { StartInfo = info, EnableRaisingEvents = true };
            server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                if (e.Data != null && e.Data.Contains("Boxline listening")) Post(delegate {
                    status.Text = "Workspace running on this computer.";
                    open.Enabled = true;
                    if (first) {
                        tokenLabel.Text = "First administrator setup token\n" + token;
                        copy.Visible = true;
                    } else tokenLabel.Text = "Your saved workspace is ready.";
                    OpenBrowser();
                });
            };
            server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) lastError = e.Data; };
            server.Exited += delegate { Post(delegate {
                open.Enabled = false;
                status.Text = "The workspace stopped.";
                if (!String.IsNullOrEmpty(lastError)) tokenLabel.Text = "Close and reopen the launcher to retry.";
            }); };
            server.Start();
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
        }
        catch (Exception error) { if (!closing) { status.Text = "Could not start the workspace."; tokenLabel.Text = error.Message; } }
    }

    private void Post(Action action)
    {
        if (!closing && IsHandleCreated) { try { BeginInvoke(action); } catch (InvalidOperationException) { } }
    }

    private void OpenBrowser()
    {
        try { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
        catch { status.Text = "Open this address in your browser: " + address; }
    }
}
