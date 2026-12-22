"""Markdown-OS is a native program; this module keeps ``markdown_os.__version__`` importable."""

from importlib.metadata import version

__version__ = version("markdown-os")
