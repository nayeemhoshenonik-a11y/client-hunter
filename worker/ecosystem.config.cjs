// pm2 দিয়ে ওয়ার্কার সবসময় চালু রাখা: pm2 start worker/ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'client-hunter-worker',
      cwd: __dirname,
      script: 'dist/index.js',
      node_args: '--env-file-if-exists=../.env',
      instances: 1, // একটাই চালান (শিডিউল দুবার না চলে)
      autorestart: true,
      max_restarts: 50,
      restart_delay: 5000,
      max_memory_restart: '700M',
      kill_timeout: 35000, // চলমান কাজ শেষ করার সময়
      time: true,
      env: { NODE_ENV: 'production' },
    },
  ],
};
