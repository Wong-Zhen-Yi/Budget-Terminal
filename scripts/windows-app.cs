// Source for the git-ignored "Budget Terminal.exe" that npm run setup:windows compiles into the checkout root.
// It holds no app code: each launch runs this checkout's shared launcher (scripts/launch-windows.ps1),
// which installs, builds and verifies the current source before opening the app, so repository
// updates take effect on the next launch. It is the Windows counterpart of the Linux desktop entry.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Budget Terminal")]
[assembly: AssemblyProduct("Budget Terminal")]
[assembly: AssemblyDescription("Builds and opens Budget Terminal from this checkout")]

static class BudgetTerminalApp
{
  [STAThread]
  static int Main()
  {
    string root = AppDomain.CurrentDomain.BaseDirectory;
    string launcher = Path.Combine(root, "scripts\\launch-windows.ps1");
    if (!File.Exists(launcher))
    {
      MessageBox.Show("Budget Terminal.exe must stay in the Budget Terminal checkout folder. Run npm run setup:windows from the checkout to recreate it.",
        "Budget Terminal", MessageBoxButtons.OK, MessageBoxIcon.Error);
      return 1;
    }
    // Show startup stages and build output in a console that closes once the app opens and stays open on failure.
    string powershell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell\\v1.0\\powershell.exe");
    ProcessStartInfo start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"));
    start.Arguments = "/d /c \"title Budget Terminal & \"" + powershell + "\" -NoProfile -ExecutionPolicy Bypass -File \"" + launcher +
      "\" || (echo. & echo Budget Terminal could not open. Check the error above. Press any key to close. & pause >nul)\"";
    start.WorkingDirectory = root;
    start.UseShellExecute = false;
    Process.Start(start);
    return 0;
  }
}
