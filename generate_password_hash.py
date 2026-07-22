"""
Run this once to generate the value for your APP_PASSWORD_HASH environment
variable. It never sends your password anywhere -- it just hashes it locally.

Usage:
    python generate_password_hash.py
"""

import getpass
from werkzeug.security import generate_password_hash

password = getpass.getpass("Choose your Ledger login password: ")
confirm = getpass.getpass("Confirm password: ")

if password != confirm:
    print("Passwords didn't match. Run the script again.")
else:
    print("\nAdd this as the APP_PASSWORD_HASH environment variable in Vercel:\n")
    print(generate_password_hash(password))
    print()
