from setuptools import find_namespace_packages, setup

setup(
    name="cli-anything-budget-terminal",
    version="0.1.0",
    description="CLI-Anything harness for Budget Terminal",
    packages=find_namespace_packages(include=["cli_anything.*"]),
    package_data={"cli_anything.budget_terminal": ["README.md", "skills/SKILL.md"]},
    install_requires=["click>=8.1", "mcp>=1.12,<2", "prompt-toolkit>=3"],
    extras_require={"test": ["pytest>=8"]},
    python_requires=">=3.10",
    entry_points={
        "console_scripts": [
            "cli-anything-budget-terminal="
            "cli_anything.budget_terminal.budget_terminal_cli:main",
        ],
    },
)
