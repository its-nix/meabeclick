import { appendFileSync } from 'node:fs';
import nodemailer from 'nodemailer';

nodemailer.createTransport = () => ({
  async sendMail(message) {
    appendFileSync(process.env.FAKE_MAIL_LOG, JSON.stringify(message) + '\n');
  },
});
