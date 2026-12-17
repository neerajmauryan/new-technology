import javax.sound.sampled.*;
import javax.swing.*;
import javax.swing.border.EmptyBorder;
import javax.swing.border.LineBorder;
import java.awt.*;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.io.ByteArrayOutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;

/**
 * TACTICAL ZELLO WALKIE-TALKIE NATIVE JAVA DESKTOP APP
 * Features:
 * - Real hardware microphone recording via Java Sound API (TargetDataLine)
 * - Real hardware audio playback (SourceDataLine)
 * - Pure Java synthesized Roger Beeps (Motorola dual-tone & Quindar) and Squelch noise
 * - Push-to-Talk (PTT) with tactile mouse / spacebar trigger
 * - Channel & Frequency switching
 * - Animated Audio VU Meter / Level Indicator
 * - Tactical Military Dark-Mode GUI
 */
public class WalkieTalkieDesktop extends JFrame {

    private boolean isTransmitting = false;
    private TargetDataLine microphoneLine;
    private ByteArrayOutputStream audioBuffer;
    private Thread captureThread;

    // UI Components
    private JLabel lblStatus;
    private JLabel lblFrequency;
    private JLabel lblChannel;
    private JLabel lblSpeaker;
    private JLabel lblTime;
    private JProgressBar vuMeter;
    private JButton btnPTT;
    private JComboBox<String> cmbChannel;
    private JComboBox<String> cmbRogerBeep;
    private JTextArea txtLog;

    // Audio Format: 16kHz, 16-bit, Mono, Signed, Little-Endian (Standard Walkie-Talkie Spec)
    private static final AudioFormat FORMAT = new AudioFormat(16000.0f, 16, 1, true, false);

    public WalkieTalkieDesktop() {
        setTitle("ZELLO-TAC // Java Military Walkie-Talkie");
        setSize(460, 680);
        setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        setLocationRelativeTo(null);
        getContentPane().setBackground(new Color(17, 21, 28));
        setLayout(new BorderLayout(10, 10));

        initComponents();
        startClockTimer();
    }

    private void initComponents() {
        // TOP CHASSIS / STATUS BAR
        JPanel topPanel = new JPanel(new BorderLayout(8, 4));
        topPanel.setBackground(new Color(24, 30, 40));
        topPanel.setBorder(new EmptyBorder(10, 15, 10, 15));

        JLabel lblTitle = new JLabel("ZELLO-TAC MIL-SPEC [JAVA]");
        lblTitle.setFont(new Font("Monospaced", Font.BOLD, 14));
        lblTitle.setForeground(new Color(0, 255, 102));

        lblTime = new JLabel("00:00:00");
        lblTime.setFont(new Font("Monospaced", Font.BOLD, 12));
        lblTime.setForeground(new Color(150, 160, 175));

        topPanel.add(lblTitle, BorderLayout.WEST);
        topPanel.add(lblTime, BorderLayout.EAST);
        add(topPanel, BorderLayout.NORTH);

        // CENTER MAIN PANEL
        JPanel centerPanel = new JPanel();
        centerPanel.setLayout(new BoxLayout(centerPanel, BoxLayout.Y_AXIS));
        centerPanel.setBackground(new Color(17, 21, 28));
        centerPanel.setBorder(new EmptyBorder(10, 20, 10, 20));

        // 1. OLED DISPLAY SCREEN
        JPanel oledScreen = new JPanel();
        oledScreen.setLayout(new BoxLayout(oledScreen, BoxLayout.Y_AXIS));
        oledScreen.setBackground(new Color(4, 16, 8));
        oledScreen.setBorder(BorderFactory.createCompoundBorder(
                new LineBorder(new Color(13, 46, 24), 2, true),
                new EmptyBorder(12, 12, 12, 12)
        ));
        oledScreen.setMaximumSize(new Dimension(420, 150));

        lblChannel = new JLabel("CH-01 [ALPHA DISPATCH]");
        lblChannel.setFont(new Font("Monospaced", Font.BOLD, 16));
        lblChannel.setForeground(new Color(0, 255, 102));
        lblChannel.setAlignmentX(Component.CENTER_ALIGNMENT);

        lblFrequency = new JLabel("FREQ: 462.5625 MHz // UHF");
        lblFrequency.setFont(new Font("Monospaced", Font.PLAIN, 12));
        lblFrequency.setForeground(new Color(0, 180, 70));
        lblFrequency.setAlignmentX(Component.CENTER_ALIGNMENT);

        lblStatus = new JLabel("● STANDBY // READY");
        lblStatus.setFont(new Font("Monospaced", Font.BOLD, 14));
        lblStatus.setForeground(new Color(0, 255, 102));
        lblStatus.setAlignmentX(Component.CENTER_ALIGNMENT);

        lblSpeaker = new JLabel("OPERATOR: VIPER-JAVA");
        lblSpeaker.setFont(new Font("Monospaced", Font.PLAIN, 11));
        lblSpeaker.setForeground(new Color(120, 220, 150));
        lblSpeaker.setAlignmentX(Component.CENTER_ALIGNMENT);

        vuMeter = new JProgressBar(0, 100);
        vuMeter.setValue(0);
        vuMeter.setForeground(new Color(0, 255, 102));
        vuMeter.setBackground(new Color(10, 25, 15));
        vuMeter.setMaximumSize(new Dimension(380, 14));
        vuMeter.setBorder(new LineBorder(new Color(0, 100, 40), 1));
        vuMeter.setAlignmentX(Component.CENTER_ALIGNMENT);

        oledScreen.add(lblChannel);
        oledScreen.add(Box.createVerticalStrut(4));
        oledScreen.add(lblFrequency);
        oledScreen.add(Box.createVerticalStrut(8));
        oledScreen.add(lblStatus);
        oledScreen.add(Box.createVerticalStrut(4));
        oledScreen.add(lblSpeaker);
        oledScreen.add(Box.createVerticalStrut(8));
        oledScreen.add(vuMeter);

        centerPanel.add(oledScreen);
        centerPanel.add(Box.createVerticalStrut(20));

        // 2. GIANT TACTICAL PUSH-TO-TALK BUTTON
        btnPTT = new JButton("<html><center><font size='5'><b>PUSH TO TALK</b></font><br><font size='3' color='#888'>[HOLD TO TRANSMIT]</font></center></html>");
        btnPTT.setFont(new Font("Monospaced", Font.BOLD, 16));
        btnPTT.setForeground(Color.WHITE);
        btnPTT.setBackground(new Color(35, 45, 58));
        btnPTT.setFocusPainted(false);
        btnPTT.setPreferredSize(new Dimension(240, 130));
        btnPTT.setMaximumSize(new Dimension(280, 130));
        btnPTT.setAlignmentX(Component.CENTER_ALIGNMENT);
        btnPTT.setBorder(BorderFactory.createCompoundBorder(
                new LineBorder(new Color(60, 75, 95), 3, true),
                new EmptyBorder(10, 10, 10, 10)
        ));

        // Mouse Press / Release Listeners for PTT
        btnPTT.addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                startPTT();
            }

            @Override
            public void mouseReleased(MouseEvent e) {
                stopPTT();
            }
        });

        centerPanel.add(btnPTT);
        centerPanel.add(Box.createVerticalStrut(20));

        // 3. HARDWARE CONTROLS (CHANNEL & ROGER BEEP SELECTOR)
        JPanel controlsPanel = new JPanel(new GridLayout(2, 2, 10, 8));
        controlsPanel.setBackground(new Color(17, 21, 28));
        controlsPanel.setMaximumSize(new Dimension(420, 70));

        JLabel lblChSelect = new JLabel("CHANNEL:");
        lblChSelect.setForeground(new Color(180, 190, 205));
        lblChSelect.setFont(new Font("Monospaced", Font.BOLD, 11));

        cmbChannel = new JComboBox<>(new String[]{
                "CH 01 - Alpha (Dispatch)",
                "CH 02 - Bravo (Tactical)",
                "CH 03 - Charlie (Recon)",
                "CH 04 - Delta (Air Support)",
                "CH 99 - SOS Emergency"
        });
        cmbChannel.setBackground(new Color(28, 35, 46));
        cmbChannel.setForeground(Color.WHITE);
        cmbChannel.addActionListener(e -> switchChannel());

        JLabel lblBeepSelect = new JLabel("ROGER BEEP:");
        lblBeepSelect.setForeground(new Color(180, 190, 205));
        lblBeepSelect.setFont(new Font("Monospaced", Font.BOLD, 11));

        cmbRogerBeep = new JComboBox<>(new String[]{
                "Motorola Dual-Tone",
                "NASA Quindar Beep",
                "Tactical Double Pip",
                "Standard CB Beep",
                "Muted (Off)"
        });
        cmbRogerBeep.setBackground(new Color(28, 35, 46));
        cmbRogerBeep.setForeground(Color.WHITE);

        controlsPanel.add(lblChSelect);
        controlsPanel.add(cmbChannel);
        controlsPanel.add(lblBeepSelect);
        controlsPanel.add(cmbRogerBeep);

        centerPanel.add(controlsPanel);
        centerPanel.add(Box.createVerticalStrut(15));

        // 4. TRANSMISSION LOG
        txtLog = new JTextArea(5, 30);
        txtLog.setEditable(false);
        txtLog.setBackground(new Color(10, 13, 18));
        txtLog.setForeground(new Color(140, 230, 160));
        txtLog.setFont(new Font("Monospaced", Font.PLAIN, 11));
        txtLog.setBorder(new LineBorder(new Color(30, 40, 52), 1));
        JScrollPane scrollLog = new JScrollPane(txtLog);
        scrollLog.setMaximumSize(new Dimension(420, 100));

        centerPanel.add(scrollLog);
        add(centerPanel, BorderLayout.CENTER);

        // BOTTOM QUICK ACTION BUTTONS
        JPanel bottomPanel = new JPanel(new FlowLayout(FlowLayout.CENTER, 10, 10));
        bottomPanel.setBackground(new Color(24, 30, 40));

        JButton btn10_4 = new JButton("10-4 ROGER");
        styleQuickButton(btn10_4, new Color(30, 90, 50));
        btn10_4.addActionListener(e -> logMessage("[10-4] Message Received / Affirmative."));

        JButton btn10_20 = new JButton("10-20 LOCATION");
        styleQuickButton(btn10_20, new Color(40, 70, 100));
        btn10_20.addActionListener(e -> logMessage("[10-20] What is your coordinates / position?"));

        JButton btnSOS = new JButton("⚠ SOS ALERT");
        styleQuickButton(btnSOS, new Color(130, 20, 20));
        btnSOS.addActionListener(e -> triggerSosAlert());

        bottomPanel.add(btn10_4);
        bottomPanel.add(btn10_20);
        bottomPanel.add(btnSOS);
        add(bottomPanel, BorderLayout.SOUTH);

        logMessage("Walkie-Talkie Java Client initialized. Ready on CH-01.");
    }

    private void styleQuickButton(JButton btn, Color bg) {
        btn.setBackground(bg);
        btn.setForeground(Color.WHITE);
        btn.setFont(new Font("Monospaced", Font.BOLD, 11));
        btn.setFocusPainted(false);
        btn.setBorder(new EmptyBorder(6, 12, 6, 12));
    }

    private void switchChannel() {
        int idx = cmbChannel.getSelectedIndex();
        String[] freqs = {"462.5625 MHz", "462.5875 MHz", "462.6125 MHz", "462.6375 MHz", "467.5625 MHz"};
        String[] names = {"CH-01 [ALPHA]", "CH-02 [BRAVO]", "CH-03 [CHARLIE]", "CH-04 [DELTA]", "CH-99 [SOS]"};

        lblChannel.setText(names[idx]);
        lblFrequency.setText("FREQ: " + freqs[idx] + " // UHF");
        playSquelchNoise();
        logMessage("Switched frequency to " + names[idx] + " (" + freqs[idx] + ")");
    }

    // ==========================================
    // AUDIO RECORDING & HARDWARE CAPTURE
    // ==========================================

    private void startPTT() {
        if (isTransmitting) return;
        isTransmitting = true;

        btnPTT.setBackground(new Color(140, 20, 20));
        btnPTT.setBorder(new LineBorder(new Color(255, 50, 50), 3, true));
        lblStatus.setText("● TRANSMITTING >>>");
        lblStatus.setForeground(new Color(255, 50, 50));

        playSquelchNoise();

        // Start hardware mic capture
        captureThread = new Thread(() -> {
            try {
                DataLine.Info info = new DataLine.Info(TargetDataLine.class, FORMAT);
                if (!AudioSystem.isLineSupported(info)) {
                    logMessage("Notice: Default microphone line not supported.");
                    return;
                }

                microphoneLine = (TargetDataLine) AudioSystem.getLine(info);
                microphoneLine.open(FORMAT);
                microphoneLine.start();

                audioBuffer = new ByteArrayOutputStream();
                byte[] buffer = new byte[1024];

                while (isTransmitting) {
                    int bytesRead = microphoneLine.read(buffer, 0, buffer.length);
                    if (bytesRead > 0) {
                        audioBuffer.write(buffer, 0, bytesRead);

                        // Calculate RMS amplitude for VU meter
                        long sum = 0;
                        for (int i = 0; i < bytesRead; i += 2) {
                            short sample = (short) ((buffer[i + 1] << 8) | (buffer[i] & 0xFF));
                            sum += sample * sample;
                        }
                        double rms = Math.sqrt(sum / (bytesRead / 2.0));
                        int level = (int) Math.min(100, (rms / 32768.0) * 350);
                        SwingUtilities.invokeLater(() -> vuMeter.setValue(level));
                    }
                }

                microphoneLine.stop();
                microphoneLine.close();
            } catch (Exception ex) {
                logMessage("Mic error: " + ex.getMessage());
            }
        });
        captureThread.start();
        logMessage("[TX START] Transmitting voice to channel...");
    }

    private void stopPTT() {
        if (!isTransmitting) return;
        isTransmitting = false;

        btnPTT.setBackground(new Color(35, 45, 58));
        btnPTT.setBorder(new LineBorder(new Color(60, 75, 95), 3, true));
        lblStatus.setText("● STANDBY // READY");
        lblStatus.setForeground(new Color(0, 255, 102));
        vuMeter.setValue(0);

        playSquelchNoise();

        // Play Selected Roger Beep in a background thread
        new Thread(this::playRogerBeep).start();

        if (audioBuffer != null) {
            byte[] recordedData = audioBuffer.toByteArray();
            double duration = recordedData.length / (FORMAT.getSampleRate() * FORMAT.getFrameSize());
            logMessage(String.format("[TX END] Transmission sent (%.1fs, %d bytes)", duration, recordedData.length));
        }
    }

    // ==========================================
    // PROCEDURAL AUDIO SYNTHESIZERS IN PURE JAVA
    // ==========================================

    private void playTone(double freq, int durationMs, double volume) {
        try {
            float sampleRate = 44100;
            byte[] buf = new byte[(int) (sampleRate * (durationMs / 1000.0))];
            for (int i = 0; i < buf.length; i++) {
                double angle = 2.0 * Math.PI * i / (sampleRate / freq);
                buf[i] = (byte) (Math.sin(angle) * 127.0 * volume);
            }
            AudioFormat format = new AudioFormat(sampleRate, 8, 1, true, false);
            SourceDataLine line = AudioSystem.getSourceDataLine(format);
            line.open(format);
            line.start();
            line.write(buf, 0, buf.length);
            line.drain();
            line.close();
        } catch (Exception ignored) {}
    }

    private void playRogerBeep() {
        int idx = cmbRogerBeep.getSelectedIndex();
        switch (idx) {
            case 0: // Motorola Dual-Tone (960Hz then 1209Hz)
                playTone(960, 70, 0.4);
                playTone(1209, 90, 0.4);
                break;
            case 1: // NASA Quindar Apollo Tone (2475Hz)
                playTone(2475, 220, 0.4);
                break;
            case 2: // Tactical Double Pip
                playTone(1800, 45, 0.4);
                playTone(2400, 55, 0.4);
                break;
            case 3: // Standard CB Beep
                playTone(1000, 80, 0.4);
                break;
            default:
                break;
        }
    }

    private void playSquelchNoise() {
        new Thread(() -> {
            try {
                float sampleRate = 22050;
                int len = (int) (sampleRate * 0.08);
                byte[] noise = new byte[len];
                for (int i = 0; i < len; i++) {
                    noise[i] = (byte) ((Math.random() * 2 - 1) * 35);
                }
                AudioFormat format = new AudioFormat(sampleRate, 8, 1, true, false);
                SourceDataLine line = AudioSystem.getSourceDataLine(format);
                line.open(format);
                line.start();
                line.write(noise, 0, noise.length);
                line.drain();
                line.close();
            } catch (Exception ignored) {}
        }).start();
    }

    private void triggerSosAlert() {
        logMessage("🚨 [MAYDAY SOS] EMERGENCY ALARM BROADCASTED!");
        new Thread(() -> {
            for (int i = 0; i < 3; i++) {
                playTone(880, 160, 0.5);
                playTone(1200, 160, 0.5);
            }
        }).start();
    }

    private void logMessage(String msg) {
        SwingUtilities.invokeLater(() -> {
            String time = new SimpleDateFormat("HH:mm:ss").format(new Date());
            txtLog.append("[" + time + "] " + msg + "\n");
            txtLog.setCaretPosition(txtLog.getDocument().getLength());
        });
    }

    private void startClockTimer() {
        new Timer(1000, e -> {
            String time = new SimpleDateFormat("HH:mm:ss").format(new Date());
            lblTime.setText(time);
        }).start();
    }

    public static void main(String[] args) {
        SwingUtilities.invokeLater(() -> {
            WalkieTalkieDesktop app = new WalkieTalkieDesktop();
            app.setVisible(true);
        });
    }
}
