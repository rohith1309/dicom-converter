export const metadata = {
  title: 'EchoLVDD AI — Doppler-Free Multi-View Diastolic Function & LAP Grading',
  description: '2D B-Mode Echocardiographic Cine Loop Analysis for LVDD Grading and LAP Estimation',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, backgroundColor: '#f8fafc', color: '#0f172a', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
