/**
 * Cravattino daily report — settings. This is the only file you edit.
 * After changing anything here, run `setup` once again (see SETUP.md).
 */
const CONFIG = {
  // Where the report goes. Several addresses: 'me@gmail.com, partner@gmail.com'
  EMAIL: 'you@example.com',

  // A long random password shared with the app (Security → Daily email).
  // Make your own: at least 24 letters and numbers, nothing guessable.
  SYNC_KEY: 'change-me-to-a-long-random-key-0123456789',

  // Your time zone and when the report is sent. Google runs it within ~15 minutes of this time.
  TIME_ZONE: 'Asia/Beirut',
  SEND_AT_HOUR: 23,      // 23 = 11 pm
  SEND_AT_MINUTE: 30,    // 0, 15, 30 or 45

  // Send the email even on days with no sales (it still shows stock and debts).
  SEND_ON_EMPTY_DAYS: true,

  // Keep a copy of every night's Excel file in Google Drive → "Cravattino reports".
  KEEP_EXCEL_IN_DRIVE: true,

  // Stock warnings: "slow" = bought this many days ago or more, with less than half sold.
  SLOW_STOCK_DAYS: 90,
};
