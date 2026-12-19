"""Tests for the PC program. Standard library only; they run on any OS (Windows calls are simulated).

Run from the repository folder:  python -m unittest discover -s server/tests -t server -v
"""

import os
import sys
import tempfile

# every test run gets its own settings folder, never the real %APPDATA%\WifiRemote
os.environ["WIFI_REMOTE_HOME"] = tempfile.mkdtemp(prefix="wifiremote-test-")
# the fake servers run on this machine: never send their requests through a proxy
os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1,localhost"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import winapi

winapi.IS_WIN = False
