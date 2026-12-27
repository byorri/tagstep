// Window for a new password when the old one is forgotten (ADR 0018). Only the user signed in at this PC can type into
// it; the page in the browser can ask for the window (LERNPILOT_PASSWORT, server/routes/session.ts), never fill it in.
// C# 5 like Starter.cs.
using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed class PasswordDialog : Form
{
    const int MinLength = 8; // as in server/auth.ts, which checks it again
    static int TextWidth { get { return Px(400); } }

    readonly Func<string, string> change;
    readonly TableLayoutPanel content = new TableLayoutPanel();
    readonly FlowLayoutPanel footer = new FlowLayoutPanel();
    readonly TextBox first = Box(), second = Box();
    readonly CheckBox show = new CheckBox();
    readonly TableLayoutPanel error = new TableLayoutPanel();
    readonly Label errorText;
    readonly Button ok = Command("Passwort ändern"), cancel = Command("Abbrechen");
    bool running;

    /// <summary>The user wants to go on to the sign-in page.</summary>
    public event Action SignIn;

    /// <param name="change">Sets the password; returns null, or why it did not work. Runs on another thread.</param>
    public PasswordDialog(Func<string, string> change)
    {
        this.change = change;
        Text = ProductInfo.Name;
        Font = SystemFonts.MessageBoxFont;
        AutoScaleMode = AutoScaleMode.None; // every length goes through Px
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        // asked for from the browser, Windows would leave it behind the browser's window
        TopMost = true;
        BackColor = SystemColors.Window;
        ForeColor = SystemColors.WindowText;

        content.AutoSize = true;
        content.AutoSizeMode = AutoSizeMode.GrowAndShrink;
        content.Dock = DockStyle.Fill;
        content.Padding = new Padding(Px(20), Px(16), Px(20), Px(12));
        footer.AutoSize = true;
        footer.Dock = DockStyle.Bottom;
        footer.FlowDirection = FlowDirection.RightToLeft;
        footer.Padding = new Padding(Px(14), Px(10), Px(14), Px(10));
        footer.BackColor = SystemColors.Control;

        show.Text = "Passwort anzeigen";
        show.AutoSize = true;
        show.CheckedChanged += (s, e) => first.UseSystemPasswordChar = second.UseSystemPasswordChar = !show.Checked;

        errorText = Paragraph("");
        errorText.MaximumSize = new Size(TextWidth - Px(28), 0);
        if (!SystemInformation.HighContrast) errorText.ForeColor = Color.FromArgb(164, 38, 44);
        var sign = new PictureBox();
        sign.Image = SystemIcons.Error.ToBitmap(); // Windows hands it out in 32 pixels only
        sign.SizeMode = PictureBoxSizeMode.Zoom;
        sign.Size = new Size(Px(16), Px(16));
        sign.Margin = new Padding(Px(3), Px(5), Px(3), 0);
        error.AutoSize = true;
        error.Margin = new Padding(0, Px(6), 0, 0);
        error.Controls.Add(sign, 0, 0);
        error.Controls.Add(errorText, 1, 0);
        error.Visible = false;

        content.Controls.Add(Heading("Neues Passwort festlegen"));
        content.Controls.Add(Paragraph(
            "Einträge, Bilder, Versionen und Sicherungen bleiben unverändert. Alle Geräte melden sich danach neu an."));
        // a label in front of its field in the tab order names the field for screen readers
        content.Controls.Add(Paragraph("Neues Passwort (mindestens " + MinLength + " Zeichen)"));
        content.Controls.Add(first);
        content.Controls.Add(Paragraph("Passwort wiederholen"));
        content.Controls.Add(second);
        content.Controls.Add(show);
        content.Controls.Add(error);
        var warning = Paragraph(
            "Nicht selbst geöffnet? Dann auf „Abbrechen“ klicken. Das bisherige Passwort bleibt gültig.");
        warning.ForeColor = SystemColors.GrayText;
        if (!SystemInformation.HighContrast) warning.ForeColor = Color.FromArgb(89, 89, 89);
        content.Controls.Add(warning);

        ok.Click += async (s, e) => await Apply();
        cancel.Click += (s, e) => Close();
        footer.Controls.Add(cancel);
        footer.Controls.Add(ok);
        cancel.TabIndex = 1;
        ok.TabIndex = 0;
        AcceptButton = ok;
        CancelButton = cancel;
        Controls.Add(content);
        Controls.Add(footer);
        ActiveControl = first;
    }

    async Task Apply()
    {
        if (running) return;
        if (first.Text.Length < MinLength)
        {
            Fail("Das Passwort braucht mindestens " + MinLength + " Zeichen.", first);
            return;
        }
        if (first.Text != second.Text)
        {
            Fail("Die beiden Passwörter stimmen nicht überein.", second);
            return;
        }
        string password = first.Text;
        Busy(true);
        string problem = await Task.Run(() => change(password));
        if (IsDisposed) return; // the app was quit meanwhile
        Busy(false);
        if (problem == null)
        {
            Done();
            return;
        }
        ok.Text = "Noch einmal";
        Fail(problem, ok);
    }

    void Busy(bool on)
    {
        running = on;
        UseWaitCursor = on;
        content.Enabled = footer.Enabled = !on;
    }

    void Fail(string message, Control next)
    {
        errorText.Text = message;
        error.Visible = true;
        next.Focus();
        next.AccessibleDescription = message; // read out with the control that gets the focus
        if (next is TextBox) ((TextBox)next).SelectAll();
    }

    void Done()
    {
        first.Clear();
        second.Clear();
        content.SuspendLayout();
        content.Controls.Clear();
        content.Controls.Add(Heading("Passwort geändert"));
        content.Controls.Add(Paragraph("Melde dich jetzt mit dem neuen Passwort an. Alle Geräte wurden abgemeldet."));
        content.Controls.Add(Paragraph("Einträge, Bilder, Versionen und Sicherungen sind unverändert."));
        content.ResumeLayout();
        footer.Controls.Clear();
        var go = Command("Zur Anmeldung");
        go.AccessibleDescription = "Passwort geändert.";
        go.Click += (s, e) =>
        {
            Close();
            if (SignIn != null) SignIn();
        };
        footer.Controls.Add(go);
        AcceptButton = CancelButton = go;
        go.Focus();
    }

    /// <summary>While the password is being written nobody should be left guessing whether it holds.</summary>
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (running && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
        base.OnFormClosing(e);
    }

    /// <summary>Pixels on this screen for a length at 100 %.</summary>
    static int Px(int length) { return (int)Math.Round(length * Starter.Scale); }

    static Label Heading(string text)
    {
        var label = Paragraph(text);
        label.Font = new Font(SystemFonts.MessageBoxFont.FontFamily, SystemFonts.MessageBoxFont.Size * 1.4f);
        return label;
    }

    static Label Paragraph(string text)
    {
        var label = new Label();
        label.Text = text;
        label.UseMnemonic = false;
        label.AutoSize = true;
        label.MaximumSize = new Size(TextWidth, 0);
        label.Margin = new Padding(0, Px(6), 0, Px(2));
        return label;
    }

    static TextBox Box()
    {
        var box = new TextBox();
        box.UseSystemPasswordChar = true;
        box.Width = TextWidth;
        box.Margin = new Padding(0, 0, 0, Px(4));
        return box;
    }

    static Button Command(string text)
    {
        var button = new Button();
        button.Text = text;
        button.AutoSize = true;
        button.MinimumSize = new Size(Px(120), Px(28));
        button.Margin = new Padding(Px(3));
        button.UseVisualStyleBackColor = true;
        return button;
    }
}
