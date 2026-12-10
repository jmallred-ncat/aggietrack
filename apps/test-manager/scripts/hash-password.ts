#!/usr/bin/env node
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import { hashPassword } from "../lib/password-auth.js";

async function main() {
  const rl = createInterface({
    input: stdin,
    output: stdout,
    terminal: true,
  });

  stdout.write("Enter password: ");
  
  if (stdin.isTTY && stdin.setRawMode) {
    stdin.setRawMode(true);
  }

  let password = "";
  
  return new Promise<void>((resolve, reject) => {
    stdin.on("data", async (char) => {
      const str = char.toString();
      
      if (str === "\n" || str === "\r") {
        if (stdin.isTTY && stdin.setRawMode) {
          stdin.setRawMode(false);
        }
        stdout.write("\n");
        
        if (!password) {
          stdout.write("Error: Password cannot be empty.\n");
          rl.close();
          reject(new Error("Empty password"));
          return;
        }

        try {
          const hash = await hashPassword(password);
          stdout.write(`\nPassword hash:\n${hash}\n`);
          rl.close();
          resolve();
        } catch (error) {
          stdout.write(`\nError: ${error instanceof Error ? error.message : "Unknown error"}\n`);
          rl.close();
          reject(error);
        }
        return;
      }
      
      if (str === "\u0003") {
        if (stdin.isTTY && stdin.setRawMode) {
          stdin.setRawMode(false);
        }
        stdout.write("\n");
        rl.close();
        reject(new Error("Cancelled"));
        return;
      }
      
      if (str === "\u007f" || str === "\b") {
        if (password.length > 0) {
          password = password.slice(0, -1);
          stdout.write("\b \b");
        }
        return;
      }
      
      if (str.charCodeAt(0) >= 32 && str.charCodeAt(0) <= 126) {
        password += str;
        stdout.write("*");
      }
    });
  });
}

main().catch((error) => {
  if (error.message !== "Cancelled") {
    console.error(error);
    process.exit(1);
  }
});
