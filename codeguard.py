from __future__ import annotations

import ast
import base64
import hashlib
import hmac
from functools import lru_cache
import json
import math
import os
import random
import sqlite3
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("CODEGUARD_HOME", ROOT / ".codeguard")).resolve()
DB_PATH = DATA_DIR / "codeguard.sqlite3"
MAX_BODY = 2_000_000
MAX_SOURCE = 24_000
CASE_LIMIT_SECONDS = 12.0
STEP_LIMIT = 25_000


DEMOS: dict[str, dict[str, Any]] = {
    "binary-search": {
        "name": "Binary search boundary",
        "function": "binary_search",
        "statement": "Return the index of target in an ascending integer array, or -1 when absent.",
        "constraints": "0 <= n <= 64; values are ascending integers in [-1000, 1000].",
        "input_format": "Python function binary_search(nums, target); nums is sorted ascending.",
        "signature": ["nums", "target"],
        "reference": "def binary_search(nums, target):\n    left = 0\n    right = len(nums) - 1\n    while left <= right:\n        mid = (left + right) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            left = mid + 1\n        else:\n            right = mid - 1\n    return -1",
        "candidate": "def binary_search(nums, target):\n    left = 0\n    right = len(nums) - 1\n    while left < right:\n        mid = (left + right) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            left = mid + 1\n        else:\n            right = mid - 1\n    return -1",
        "fix": "def binary_search(nums, target):\n    left = 0\n    right = len(nums) - 1\n    while left <= right:\n        mid = (left + right) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            left = mid + 1\n        else:\n            right = mid - 1\n    return -1",
        "fault": "boundary",
    },
    "max-subarray": {
        "name": "Maximum subarray",
        "function": "max_subarray",
        "statement": "Return the largest sum of a non-empty contiguous subarray.",
        "constraints": "1 <= n <= 64; each value is an integer in [-1000, 1000].",
        "input_format": "Python function max_subarray(nums); nums is non-empty.",
        "signature": ["nums"],
        "reference": "def max_subarray(nums):\n    best = nums[0]\n    current = nums[0]\n    for i in range(1, len(nums)):\n        current = max(nums[i], current + nums[i])\n        best = max(best, current)\n    return best",
        "candidate": "def max_subarray(nums):\n    best = 0\n    current = 0\n    for i in range(len(nums)):\n        current = max(0, current + nums[i])\n        best = max(best, current)\n    return best",
        "fix": "def max_subarray(nums):\n    best = nums[0]\n    current = nums[0]\n    for i in range(1, len(nums)):\n        current = max(nums[i], current + nums[i])\n        best = max(best, current)\n    return best",
        "fault": "initialization",
    },
    "duplicates": {
        "name": "Duplicate handling",
        "function": "unique_in_order",
        "statement": "Return distinct values in their original first-occurrence order.",
        "constraints": "0 <= n <= 64; integer values are in [-1000, 1000]. Input may be unsorted.",
        "input_format": "Python function unique_in_order(nums); input order is significant.",
        "signature": ["nums"],
        "reference": "def unique_in_order(nums):\n    result = []\n    for value in nums:\n        if value not in result:\n            result.append(value)\n    return result",
        "candidate": "def unique_in_order(nums):\n    if len(nums) == 0:\n        return []\n    result = [nums[0]]\n    for i in range(1, len(nums)):\n        if nums[i] != nums[i - 1]:\n            result.append(nums[i])\n    return result",
        "fix": "def unique_in_order(nums):\n    result = []\n    for value in nums:\n        if value not in result:\n            result.append(value)\n    return result",
        "fault": "duplicates",
    },
    "kth-smallest": {
        "name": "Sorting assumption",
        "function": "kth_smallest",
        "statement": "Return the value at zero-based rank k after sorting nums in ascending order.",
        "constraints": "1 <= n <= 64; 0 <= k < n; values are integers in [-1000, 1000]. Input is not guaranteed sorted.",
        "input_format": "Python function kth_smallest(nums, k); k is zero-based.",
        "signature": ["nums", "k"],
        "reference": "def kth_smallest(nums, k):\n    ordered = sorted(nums)\n    return ordered[k]",
        "candidate": "def kth_smallest(nums, k):\n    return nums[k]",
        "fix": "def kth_smallest(nums, k):\n    ordered = sorted(nums)\n    return ordered[k]",
        "fault": "sorting",
    },
    "count-positive": {
        "name": "Off-by-one loop",
        "function": "count_positive",
        "statement": "Count the elements strictly greater than zero.",
        "constraints": "0 <= n <= 64; values are integers in [-1000, 1000].",
        "input_format": "Python function count_positive(nums).",
        "signature": ["nums"],
        "reference": "def count_positive(nums):\n    count = 0\n    for i in range(len(nums)):\n        if nums[i] > 0:\n            count += 1\n    return count",
        "candidate": "def count_positive(nums):\n    count = 0\n    for i in range(len(nums) - 1):\n        if nums[i] > 0:\n            count += 1\n    return count",
        "fix": "def count_positive(nums):\n    count = 0\n    for i in range(len(nums)):\n        if nums[i] > 0:\n            count += 1\n    return count",
        "fault": "off-by-one",
    },
}


class CodeIssue(Exception):
    def __init__(self, message: str, line: int | None = None, kind: str = "Runtime error"):
        super().__init__(message)
        self.line = line
        self.kind = kind


class ReturnValue(Exception):
    def __init__(self, value: Any):
        self.value = value


@lru_cache(maxsize=64)
def parse_function(source: str, function_name: str) -> ast.FunctionDef:
    try:
        tree = ast.parse(source, mode="exec")
    except SyntaxError as exc:
        raise CodeIssue(exc.msg, exc.lineno, "Syntax error") from exc
    except RecursionError as exc:
        raise CodeIssue("Python parser nesting limit exceeded.", kind="Input error") from exc
    if len(list(ast.walk(tree))) > 1200:
        raise CodeIssue("Source exceeds the supported syntax-tree size.", kind="Unsupported syntax")
    if len(tree.body) != 1 or not isinstance(tree.body[0], ast.FunctionDef):
        raise CodeIssue("Define exactly one top-level function; imports and top-level statements are unsupported.", kind="Unsupported syntax")
    function = tree.body[0]
    expected_names = RestrictedInterpreter._expected_names(function_name)
    if function.name != function_name or function.decorator_list or function.args.vararg or function.args.kwarg or function.args.kwonlyargs or function.args.defaults:
        raise CodeIssue(f"Define one undecorated {function_name} function with positional parameters only.", function.lineno, "Unsupported syntax")
    if [arg.arg for arg in function.args.args] != expected_names:
        raise CodeIssue(f"Expected parameters: {', '.join(expected_names)}.", function.lineno, "Unsupported syntax")
    return function


class RestrictedInterpreter:
    """Interprets an allowlisted Python AST; submitted source is never compiled or eval'ed."""

    def __init__(self, source: str, function_name: str, args: list[Any]):
        if not isinstance(source, str) or len(source) > MAX_SOURCE:
            raise CodeIssue(f"Source must be text no longer than {MAX_SOURCE} characters.", kind="Input error")
        self.function = parse_function(source, function_name)
        self.env = dict(zip(self._expected_names(function_name), args))
        self.steps = 0

    @staticmethod
    def _expected_names(function_name: str) -> list[str]:
        for demo in DEMOS.values():
            if demo["function"] == function_name:
                return demo["signature"]
        raise CodeIssue("Unknown supported function template.", kind="Input error")

    def tick(self, node: ast.AST) -> None:
        self.steps += 1
        if self.steps > STEP_LIMIT:
            raise CodeIssue("Interpreter instruction limit exceeded.", getattr(node, "lineno", None), "Complexity limit")

    def run(self) -> Any:
        try:
            self.exec_block(self.function.body)
        except ReturnValue as result:
            return result.value
        return None

    def exec_block(self, statements: list[ast.stmt]) -> None:
        for node in statements:
            self.tick(node)
            if isinstance(node, ast.Return):
                raise ReturnValue(self.expr(node.value) if node.value else None)
            if isinstance(node, ast.Assign):
                if len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
                    self.fail(node, "Only simple variable assignments are supported.")
                self.env[node.targets[0].id] = self.expr(node.value)
            elif isinstance(node, ast.AnnAssign):
                if not isinstance(node.target, ast.Name) or node.value is None:
                    self.fail(node, "Only initialized simple variable annotations are supported.")
                self.env[node.target.id] = self.expr(node.value)
            elif isinstance(node, ast.AugAssign):
                if not isinstance(node.target, ast.Name) or node.target.id not in self.env:
                    self.fail(node, "Augmented assignment requires an existing variable.")
                self.env[node.target.id] = self.apply_binop(node.op, self.env[node.target.id], self.expr(node.value), node)
            elif isinstance(node, ast.If):
                self.exec_block(node.body if self.expr(node.test) else node.orelse)
            elif isinstance(node, ast.For):
                if not isinstance(node.target, ast.Name):
                    self.fail(node, "Only a simple variable may be used as a loop target.")
                iterable = self.expr(node.iter)
                if not isinstance(iterable, (list, range)) or len(iterable) > 10_000:
                    self.fail(node, "Loops must iterate over bounded lists or range() (maximum 10,000 values).", "Complexity limit")
                for value in iterable:
                    self.tick(node)
                    self.env[node.target.id] = value
                    self.exec_block(node.body)
                self.exec_block(node.orelse)
            elif isinstance(node, ast.While):
                while self.expr(node.test):
                    self.tick(node)
                    self.exec_block(node.body)
                self.exec_block(node.orelse)
            elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                self.expr(node.value)
            elif isinstance(node, ast.Pass):
                continue
            else:
                self.fail(node, f"Unsupported statement: {type(node).__name__}.", "Unsupported syntax")

    def expr(self, node: ast.expr | None) -> Any:
        if node is None:
            return None
        self.tick(node)
        if isinstance(node, ast.Constant) and (node.value is None or isinstance(node.value, (bool, int, float, str))):
            return node.value
        if isinstance(node, ast.Name):
            if node.id.startswith("__") or node.id not in self.env:
                self.fail(node, f"Unknown or restricted name: {node.id}.", "Unsupported syntax")
            return self.env[node.id]
        if isinstance(node, ast.List):
            return [self.expr(item) for item in node.elts]
        if isinstance(node, ast.Tuple):
            return tuple(self.expr(item) for item in node.elts)
        if isinstance(node, ast.BinOp):
            return self.apply_binop(node.op, self.expr(node.left), self.expr(node.right), node)
        if isinstance(node, ast.UnaryOp):
            value = self.expr(node.operand)
            if isinstance(node.op, ast.USub):
                return -value
            if isinstance(node.op, ast.UAdd):
                return +value
            if isinstance(node.op, ast.Not):
                return not value
            self.fail(node, "Unsupported unary operator.")
        if isinstance(node, ast.Compare):
            left = self.expr(node.left)
            for operation, comparator in zip(node.ops, node.comparators):
                right = self.expr(comparator)
                try:
                    passed = self.apply_compare(operation, left, right)
                except (TypeError, ValueError) as exc:
                    self.fail(node, str(exc))
                if not passed:
                    return False
                left = right
            return True
        if isinstance(node, ast.BoolOp):
            result = self.expr(node.values[0])
            for value_node in node.values[1:]:
                if isinstance(node.op, ast.And) and not result:
                    return result
                if isinstance(node.op, ast.Or) and result:
                    return result
                result = self.expr(value_node)
            return result
        if isinstance(node, ast.Subscript):
            collection = self.expr(node.value)
            index = self.expr(node.slice)
            if not isinstance(collection, (list, tuple, str)) or not isinstance(index, int):
                self.fail(node, "Indexing is limited to lists, tuples, and strings with integer indices.")
            try:
                return collection[index]
            except IndexError as exc:
                self.fail(node, "list index out of range")
        if isinstance(node, ast.Call):
            return self.call(node)
        self.fail(node, f"Unsupported expression: {type(node).__name__}.", "Unsupported syntax")

    def call(self, node: ast.Call) -> Any:
        if node.keywords:
            self.fail(node, "Keyword arguments are unsupported.", "Unsupported syntax")
        args = [self.expr(arg) for arg in node.args]
        if isinstance(node.func, ast.Name):
            name = node.func.id
            builtins: dict[str, Any] = {"len": len, "abs": abs, "max": max, "min": min, "sum": sum, "sorted": sorted}
            if name == "range":
                if not 1 <= len(args) <= 3 or not all(isinstance(item, int) for item in args):
                    self.fail(node, "range() requires one to three integer arguments.")
                try:
                    result = range(*args)
                except ValueError as exc:
                    self.fail(node, str(exc))
                if len(result) > 10_000:
                    self.fail(node, "range() exceeds 10,000 values.", "Complexity limit")
                return result
            if name not in builtins:
                self.fail(node, f"Call to {name}() is not permitted.", "Unsupported syntax")
            try:
                return builtins[name](*args)
            except (TypeError, ValueError, ZeroDivisionError, OverflowError) as exc:
                self.fail(node, str(exc))
        if isinstance(node.func, ast.Attribute):
            receiver = self.expr(node.func.value)
            if node.func.attr == "append" and isinstance(receiver, list) and len(args) == 1:
                if len(receiver) >= 10_000:
                    self.fail(node, "List append exceeds 10,000 elements.", "Complexity limit")
                receiver.append(args[0])
                return None
            self.fail(node, f"Method call .{node.func.attr}() is not permitted.", "Unsupported syntax")
        self.fail(node, "Dynamic calls are not permitted.", "Unsupported syntax")

    def apply_binop(self, operator: ast.operator, left: Any, right: Any, node: ast.AST) -> Any:
        if isinstance(operator, ast.Mult):
            repeated = left if isinstance(left, (str, list, tuple)) else right if isinstance(right, (str, list, tuple)) else None
            multiplier = right if repeated is left else left
            if repeated is not None and isinstance(multiplier, int) and len(repeated) * max(0, multiplier) > 10_000:
                self.fail(node, "Repeated collection would exceed 10,000 elements.", "Complexity limit")
        if isinstance(operator, ast.Add) and isinstance(left, (str, list, tuple)) and isinstance(right, type(left)):
            if len(left) + len(right) > 10_000:
                self.fail(node, "Combined collection would exceed 10,000 elements.", "Complexity limit")
        operations = {
            ast.Add: lambda: left + right,
            ast.Sub: lambda: left - right,
            ast.Mult: lambda: left * right,
            ast.FloorDiv: lambda: left // right,
            ast.Div: lambda: left / right,
            ast.Mod: lambda: left % right,
        }
        operation = next((fn for kind, fn in operations.items() if isinstance(operator, kind)), None)
        if operation is None:
            self.fail(node, "Unsupported arithmetic operator.", "Unsupported syntax")
        try:
            value = operation()
            if isinstance(value, (int, float)) and (not math.isfinite(value) if isinstance(value, float) else abs(value).bit_length() > 4096):
                self.fail(node, "Numeric result exceeds interpreter limits.", "Complexity limit")
            if isinstance(value, (str, list, tuple)) and len(value) > 10_000:
                self.fail(node, "Collection result exceeds interpreter limits.", "Complexity limit")
            return value
        except ZeroDivisionError as exc:
            self.fail(node, "division by zero", "Division by zero")
        except (TypeError, OverflowError) as exc:
            self.fail(node, str(exc))

    @staticmethod
    def apply_compare(operator: ast.cmpop, left: Any, right: Any) -> bool:
        if isinstance(operator, ast.Eq):
            return left == right
        if isinstance(operator, ast.NotEq):
            return left != right
        if isinstance(operator, ast.Lt):
            return left < right
        if isinstance(operator, ast.LtE):
            return left <= right
        if isinstance(operator, ast.Gt):
            return left > right
        if isinstance(operator, ast.GtE):
            return left >= right
        if isinstance(operator, ast.In):
            return left in right
        if isinstance(operator, ast.NotIn):
            return left not in right
        raise ValueError("Unsupported comparison operator.")

    @staticmethod
    def fail(node: ast.AST, message: str, kind: str = "Runtime error") -> None:
        raise CodeIssue(message, getattr(node, "lineno", None), kind)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def json_value(value: Any) -> Any:
    if isinstance(value, (list, tuple)):
        return [json_value(item) for item in value]
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    return str(value)


def validate_args(demo_id: str, args: Any) -> None:
    if not isinstance(args, list) or len(args) != len(DEMOS[demo_id]["signature"]):
        raise ValueError(f"Expected {len(DEMOS[demo_id]['signature'])} function argument(s).")
    values = args[0]
    minimum_size = 1 if demo_id in ("max-subarray", "kth-smallest") else 0
    if not isinstance(values, list) or not minimum_size <= len(values) <= 64:
        raise ValueError(f"Array length must be between {minimum_size} and 64 for this template.")
    if any(isinstance(value, bool) or not isinstance(value, int) or not -1000 <= value <= 1000 for value in values):
        raise ValueError("Array values must be integers in [-1000, 1000].")
    if demo_id == "binary-search":
        target = args[1]
        if isinstance(target, bool) or not isinstance(target, int):
            raise ValueError("Binary-search target must be an integer.")
        if any(values[i] > values[i + 1] for i in range(len(values) - 1)):
            raise ValueError("Binary-search input must be sorted ascending.")
    if demo_id == "kth-smallest":
        rank = args[1]
        if isinstance(rank, bool) or not isinstance(rank, int) or not 0 <= rank < len(values):
            raise ValueError("k must be a zero-based index within the array.")


def invoke(source: str, demo_id: str, args: list[Any]) -> dict[str, Any]:
    try:
        value = RestrictedInterpreter(source, DEMOS[demo_id]["function"], args).run()
        return {"ok": True, "value": json_value(value), "line": None, "error": None, "category": None}
    except CodeIssue as exc:
        category = "Potential complexity problem" if exc.kind == "Complexity limit" else exc.kind
        return {"ok": False, "value": None, "line": exc.line, "error": str(exc), "category": category}
    except (IndexError, ZeroDivisionError, TypeError, ValueError, OverflowError) as exc:
        return {"ok": False, "value": None, "line": None, "error": str(exc), "category": "Runtime error"}


def oracle(demo_id: str, args: list[Any]) -> Any:
    values = args[0]
    if demo_id == "binary-search":
        target = args[1]
        try:
            return values.index(target)
        except ValueError:
            return -1
    if demo_id == "max-subarray":
        current = best = values[0]
        for value in values[1:]:
            current = max(value, current + value)
            best = max(best, current)
        return best
    if demo_id == "duplicates":
        return list(dict.fromkeys(values))
    if demo_id == "kth-smallest":
        return sorted(values)[args[1]]
    if demo_id == "count-positive":
        return sum(value > 0 for value in values)
    raise ValueError("Unknown problem template.")


def output_matches(demo_id: str, args: list[Any], value: Any, expected: Any) -> bool:
    if demo_id == "binary-search":
        nums, target = args
        if target not in nums:
            return value == -1
        return isinstance(value, int) and not isinstance(value, bool) and 0 <= value < len(nums) and nums[value] == target
    return value == expected


def generate_case(demo_id: str, index: int, count: int, rng: random.Random) -> tuple[list[Any], str]:
    phase = index % 10
    size = 1 if count <= 10 else 1 + (index % 32)
    is_stress = count > 10 and index % 20 == 19
    if is_stress:
        size = 64
    def tagged(args: list[Any], label: str) -> tuple[list[Any], str]:
        return args, "stress-" + label if is_stress else label
    if demo_id == "binary-search":
        if phase == 0:
            nums = []
            target = 0
            return tagged([nums, target], "boundary-empty")
        size = min(size, 64)
        nums = sorted(rng.randint(-1000, 1000) for _ in range(size))
        if phase == 1:
            if count <= 10:
                nums = [-1, 2]
            return tagged([nums, nums[0]], "boundary-first")
        if phase == 2:
            return tagged([nums, nums[-1]], "boundary-last")
        if phase == 3:
            return tagged([nums, 1001], "boundary-absent")
        if phase == 4:
            nums = [7] * size
            return tagged([nums, 7], "duplicate-values")
        return tagged([nums, rng.choice(nums) if rng.random() < 0.5 else rng.randint(-1000, 1000)], "seeded-random")
    if demo_id == "max-subarray":
        size = min(size, 64)
        if phase == 0:
            return tagged([[-1000] * size, 1], "all-negative-minimum")
        if phase == 1:
            return tagged([[1000] * size, 1], "all-positive-maximum")
        if phase == 2:
            return tagged([[-1, 5, -2, 6, -1000], 1], "mixed-boundary")
        if phase == 3:
            return tagged([[0] * size, 1], "all-zero")
        return tagged([[rng.randint(-1000, 1000) for _ in range(size)], 1], "seeded-random")
    if demo_id == "duplicates":
        size = min(size, 64)
        if phase == 0:
            return tagged([[4, 1, 4, 2, 1][:max(size, 5)], 1], "non-adjacent-duplicates")
        if phase == 1:
            return tagged([[3] * max(size, 2), 1], "all-duplicate")
        if phase == 2:
            return tagged([list(range(size)), 1], "sorted-unique")
        if phase == 3:
            return tagged([list(range(size - 1, -1, -1)), 1], "reverse-sorted")
        return tagged([[rng.randint(-8, 8) for _ in range(size)], 1], "seeded-random")
    if demo_id == "kth-smallest":
        size = min(max(size, 4), 64)
        if phase == 0:
            nums = [9, -4, 7, 0][:size]
            return tagged([nums, 0], "minimum-rank-unsorted")
        if phase == 1:
            nums = [9, -4, 7, 0][:size]
            return tagged([nums, len(nums) - 1], "maximum-rank-unsorted")
        nums = [rng.randint(-1000, 1000) for _ in range(size)]
        return tagged([nums, rng.randrange(size)], "seeded-random")
    size = min(size, 64)
    if phase == 0:
        return tagged([[1], 1], "last-element-positive")
    if phase == 1:
        return tagged([[-1, 0], 1], "minimum-boundary")
    if phase == 2:
        return tagged([[1, 2, 3], 1], "all-positive")
    if phase == 3:
        return tagged([[-1, -2, -3], 1], "all-negative")
    return tagged([[rng.randint(-1000, 1000) for _ in range(size)], 1], "seeded-random")


def classify_issue(output: dict[str, Any], demo_id: str, source: str, args: list[Any], expected: Any) -> dict[str, Any] | None:
    if not output["ok"]:
        category = output["category"]
        message = output["error"] or ""
        if "index out of range" in message:
            category = "Index error"
        elif "division by zero" in message:
            category = "Division by zero"
        elif category == "Complexity limit":
            category = "Potential complexity problem"
        return {
            "category": category,
            "line": output["line"],
            "explanation": message,
            "suggestion": "Review the reported operation and keep the implementation within the supported Python subset.",
            "confirmed": category in ("Syntax error", "Runtime error", "Index error", "Division by zero", "Unsupported syntax", "Potential complexity problem"),
        }
    if output_matches(demo_id, args, output["value"], expected):
        return None
    source_lower = source.lower()
    if demo_id == "max-subarray" and ("best = 0" in source_lower or "current = 0" in source_lower):
        category, explanation, suggestion = "Incorrect initialisation", "Zero initialization loses the correct answer when every allowed subarray sum is negative.", "Initialize the running and best sums from the first input element."
        line = next((index for index, value in enumerate(source.splitlines(), 1) if "best = 0" in value or "current = 0" in value), None)
    elif demo_id == "binary-search" and "left < right" in source_lower:
        category, explanation, suggestion = "Off-by-one / boundary error", "An exclusive loop condition can skip the final remaining candidate.", "Use a consistent inclusive interval (left <= right, right = len(nums) - 1)."
        line = next((index for index, value in enumerate(source.splitlines(), 1) if "left < right" in value), None)
    elif demo_id == "duplicates" and "nums[i - 1]" in source_lower:
        category, explanation, suggestion = "Incorrect algorithmic assumption", "Comparing only adjacent values assumes duplicates are adjacent, but input order is unconstrained.", "Track values already emitted instead of comparing only with the previous element."
        line = next((index for index, value in enumerate(source.splitlines(), 1) if "nums[i - 1]" in value), None)
    elif demo_id == "kth-smallest" and "sorted(" not in source_lower:
        category, explanation, suggestion = "Incorrect algorithmic assumption", "Selecting nums[k] assumes the input is already sorted; the contract does not guarantee that.", "Select the rank from sorted(nums), or use a selection algorithm."
        line = next((index for index, value in enumerate(source.splitlines(), 1) if "return nums[k]" in value), None)
    elif demo_id == "count-positive" and "len(nums) - 1" in source_lower:
        category, explanation, suggestion = "Off-by-one error", "The loop stops before the last element, which can be a valid positive value.", "Iterate over range(len(nums))."
        line = next((index for index, value in enumerate(source.splitlines(), 1) if "len(nums) - 1" in value), None)
    else:
        category, explanation, suggestion = "Logical error", "The returned value differs from the independent template oracle for this input.", "Trace this input through the implementation and compare each branch with the problem contract."
        line = None
    return {"category": category, "line": line, "explanation": explanation, "suggestion": suggestion, "confirmed": True}


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH, factory=ClosingConnection) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY, project_id TEXT NOT NULL, demo_id TEXT NOT NULL,
                seed INTEGER NOT NULL, case_count INTEGER NOT NULL, result_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS error_dna (
                fingerprint TEXT PRIMARY KEY, project_id TEXT NOT NULL, category TEXT NOT NULL,
                count INTEGER NOT NULL, source TEXT NOT NULL, trigger_json TEXT NOT NULL,
                suggestion TEXT NOT NULL, user_correction TEXT, verification_json TEXT,
                first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, recurrence_json TEXT NOT NULL,
                demo_mode INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
                session_id TEXT NOT NULL, demo_id TEXT NOT NULL, code TEXT NOT NULL,
                reference_code TEXT NOT NULL DEFAULT '',
                pass_rate REAL NOT NULL, error_categories TEXT NOT NULL, created_at TEXT NOT NULL,
                demo_mode INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY, value TEXT NOT NULL
            );
            INSERT OR IGNORE INTO settings(key, value) VALUES ('pro_unlocked', 'false');
            """
        )
        columns = {row[1] for row in db.execute("PRAGMA table_info(error_dna)")}
        if "demo_mode" not in columns:
            db.execute("ALTER TABLE error_dna ADD COLUMN demo_mode INTEGER NOT NULL DEFAULT 0")
        version_columns = {row[1] for row in db.execute("PRAGMA table_info(versions)")}
        if "demo_mode" not in version_columns:
            db.execute("ALTER TABLE versions ADD COLUMN demo_mode INTEGER NOT NULL DEFAULT 0")
        if "reference_code" not in version_columns:
            db.execute("ALTER TABLE versions ADD COLUMN reference_code TEXT NOT NULL DEFAULT ''")
        db.execute("PRAGMA foreign_keys=ON")
        db.commit()


class ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type: Any, exc_value: Any, traceback: Any) -> bool:
        try:
            return bool(super().__exit__(exc_type, exc_value, traceback))
        finally:
            self.close()


def connect_db() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, factory=ClosingConnection)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


def ensure_project(db: sqlite3.Connection, project_id: str, name: str = "My workspace") -> str:
    safe_id = project_id if isinstance(project_id, str) and 1 <= len(project_id) <= 80 else "default"
    db.execute("INSERT OR IGNORE INTO projects(id,name,created_at) VALUES(?,?,?)", (safe_id, name[:100], utc_now()))
    return safe_id


def suite_stats(rows: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(rows)
    passed = sum(row["status"] == "Passed" for row in rows)
    failed = sum(row["status"] != "Passed" for row in rows)
    boundary_rows = [row for row in rows if any(word in tag for tag in row["tags"] for word in ("boundary", "minimum", "maximum"))]
    boundary = len(boundary_rows)
    adversarial_rows = [row for row in rows if row["tags"] != ["seeded-random"] and row["tags"] != ["custom"]]
    adversarial_coverage = len(adversarial_rows) / total if total else 0
    stress_rows = [row for row in rows if any("stress" in tag for tag in row["tags"])]
    adversarial = sum(row["status"] == "Passed" for row in adversarial_rows)
    stress_passed = sum(row["status"] == "Passed" for row in stress_rows)
    mutant_killed = sum(row["mutant_killed"] for row in rows)
    consistent_count = sum(row.get("consistent", False) for row in rows)
    confidence = None if not total else round((passed / total) * (0.55 + 0.25 * (boundary / total) + 0.2 * adversarial_coverage) * 100, 1)
    return {
        "total": total, "passed": passed, "failed": failed,
        "pass_rate": round(passed / total * 100, 1) if total else 0,
        "boundary_coverage": round(boundary / total * 100, 1) if total else 0,
        "adversarial_performance": round(adversarial / len(adversarial_rows) * 100, 1) if adversarial_rows else 0,
        "adversarial_coverage": round(adversarial_coverage * 100, 1),
        "stress_performance": round(stress_passed / len(stress_rows) * 100, 1) if stress_rows else None,
        "execution_time_ms": round(sum(row["duration_ms"] for row in rows), 2),
        "execution_consistency": round(consistent_count / total * 100, 1) if total else 0,
        "mutation_detection_rate": round(mutant_killed / total * 100, 1) if total else 0,
        "confidence": confidence,
        "confidence_formula": "pass_rate × (0.55 + 0.25 × boundary_coverage + 0.20 × adversarial_coverage); heuristic only, not a correctness guarantee.",
        "coverage_warning": "Small finite suites cannot establish correctness; inspect constraints and add representative custom cases." if total < 100 else "Finite tests are evidence, not a proof of correctness.",
    }


def run_validation(payload: dict[str, Any]) -> dict[str, Any]:
    demo_id = payload.get("demo_id")
    if demo_id not in DEMOS:
        raise ValueError("Choose one of the supported problem templates.")
    count = payload.get("case_count", 10)
    if count not in (10, 50, 100, 500, 1000, 10000):
        raise ValueError("Test count must be 10, 50, 100, 500, 1000 or 10000.")
    seed = payload.get("seed", 1337)
    if not isinstance(seed, int) or not -(2**31) <= seed < 2**32:
        raise ValueError("Seed must be an integer from -2147483648 to 4294967295.")
    project_id = payload.get("project_id", "default")
    reference = payload.get("reference", DEMOS[demo_id]["reference"])
    candidate = payload.get("candidate", DEMOS[demo_id]["candidate"])
    if len(reference) > MAX_SOURCE or len(candidate) > MAX_SOURCE:
        raise ValueError(f"Code must be no longer than {MAX_SOURCE} characters.")
    custom_cases = payload.get("custom_cases", [])
    demo_mode = bool(payload.get("demonstration", False))
    if not isinstance(custom_cases, list) or len(custom_cases) > 100:
        raise ValueError("Provide at most 100 custom cases.")
    rng = random.Random(seed)
    rows = []
    started = time.monotonic()
    sample_limit = count
    project_id = str(project_id)[:80]
    with connect_db() as db:
        ensure_project(db, project_id)
        prior = db.execute("SELECT category, count FROM error_dna WHERE project_id=? AND demo_mode=?", (project_id, int(demo_mode))).fetchall()
        historical_categories = [row["category"] for row in prior]
        # Additional requested tests beyond the selected suite are explicitly displayed.
        priority_terms: list[str] = []
        if demo_id == "binary-search" and any("boundary" in category.lower() or "off-by-one" in category.lower() for category in historical_categories):
            priority_terms = ["boundary-last", "boundary-first", "boundary-absent"]
        elif demo_id == "max-subarray" and any("initial" in category.lower() for category in historical_categories):
            priority_terms = ["all-negative-minimum"]
        elif demo_id == "duplicates" and any("assumption" in category.lower() for category in historical_categories):
            priority_terms = ["non-adjacent-duplicates"]
        elif demo_id == "kth-smallest" and any("assumption" in category.lower() for category in historical_categories):
            priority_terms = ["minimum-rank-unsorted", "maximum-rank-unsorted"]
        elif demo_id == "count-positive" and any("off-by-one" in category.lower() for category in historical_categories):
            priority_terms = ["last-element-positive"]
        generated = [generate_case(demo_id, index, count, rng) for index in range(sample_limit)]
        if priority_terms:
            generated.sort(key=lambda test: (0 if any(term in test[1] for term in priority_terms) else 1))
        for index, (args, tag) in enumerate(generated):
            if time.monotonic() - started > CASE_LIMIT_SECONDS:
                break
            if any(term in tag for term in priority_terms):
                tag = "history-priority-" + tag
            expected = oracle(demo_id, args)
            ref_start = time.perf_counter()
            ref_output = invoke(reference, demo_id, args)
            candidate_output = invoke(candidate, demo_id, args)
            repeated_output = invoke(candidate, demo_id, args)
            elapsed = (time.perf_counter() - ref_start) * 1000
            ref_issue = classify_issue(ref_output, demo_id, reference, args, expected)
            candidate_issue = classify_issue(candidate_output, demo_id, candidate, args, expected)
            if not ref_output["ok"] or not output_matches(demo_id, args, ref_output["value"], expected):
                status = "Reference error"
                issue = ref_issue or {"category": "Reference mismatch", "line": None, "explanation": "Reference output does not match the independent template oracle.", "suggestion": "Correct the reference implementation before evaluating the candidate.", "confirmed": True}
            elif candidate_issue:
                status = candidate_issue["category"]
                issue = candidate_issue
            else:
                status = "Passed"
                issue = None
            mutant_output = invoke(DEMOS[demo_id]["candidate"], demo_id, args)
            mutant_killed = mutant_output["ok"] and not output_matches(demo_id, args, mutant_output["value"], expected)
            consistent = (candidate_output["ok"] == repeated_output["ok"]
                          and candidate_output["value"] == repeated_output["value"]
                          and candidate_output["error"] == repeated_output["error"])
            if candidate_issue:
                category = issue["category"] if issue else "Logical error"
                canonical = ("demo:" if demo_mode else "user:") + category + ":" + demo_id + ":" + issue["explanation"] if issue else ("demo:" if demo_mode else "user:") + category + ":" + demo_id
                fingerprint = hashlib.sha256((project_id + ":" + canonical).encode("utf-8")).hexdigest()[:20]
                now = utc_now()
                actual = candidate_output["value"] if candidate_output["ok"] else {"error": candidate_output["error"], "line": candidate_output["line"]}
                db.execute(
                    """INSERT INTO error_dna(fingerprint,project_id,category,count,source,trigger_json,suggestion,
                       first_seen,last_seen,recurrence_json,demo_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                       ON CONFLICT(fingerprint) DO UPDATE SET count=count+1,source=excluded.source,
                       trigger_json=excluded.trigger_json,suggestion=excluded.suggestion,
                       last_seen=excluded.last_seen,recurrence_json=json_insert(recurrence_json,'$[#]',excluded.last_seen)""",
                    (fingerprint, project_id, category, 1, candidate, json.dumps({"args": args, "expected": expected, "actual": actual}), issue["suggestion"] if issue else "", now, now, "[]", int(demo_mode)),
                )
            rows.append({
                "id": f"T{index + 1:05d}", "args": args, "tags": [tag], "expected": expected,
                "reference_output": ref_output["value"] if ref_output["ok"] else None,
                "candidate_output": candidate_output["value"] if candidate_output["ok"] else None,
                "reference_error": ref_output if not ref_output["ok"] else None,
                "candidate_error": candidate_output if not candidate_output["ok"] else None,
                "status": status, "issue": issue, "duration_ms": round(elapsed, 4),
                "mutant_killed": mutant_killed, "consistent": consistent,
            })
        for case_index, custom in enumerate(custom_cases):
            if time.monotonic() - started > CASE_LIMIT_SECONDS:
                break
            if not isinstance(custom, dict) or not isinstance(custom.get("args"), list) or len(custom["args"]) != len(DEMOS[demo_id]["signature"]):
                raise ValueError(f"Custom case {case_index + 1} has an invalid args array.")
            validate_args(demo_id, custom["args"])
            try:
                expected = oracle(demo_id, custom["args"])
            except (IndexError, TypeError, ValueError) as exc:
                raise ValueError(f"Custom case {case_index + 1} violates template constraints: {exc}") from exc
            ref_output = invoke(reference, demo_id, custom["args"])
            candidate_output = invoke(candidate, demo_id, custom["args"])
            issue = classify_issue(candidate_output, demo_id, candidate, custom["args"], expected)
            status = "Reference error" if not ref_output["ok"] or not output_matches(demo_id, custom["args"], ref_output["value"], expected) else (issue["category"] if issue else "Passed")
            rows.append({
                "id": f"C{case_index + 1:03d}", "args": custom["args"], "tags": ["custom"], "expected": expected,
                "reference_output": ref_output["value"] if ref_output["ok"] else None,
                "candidate_output": candidate_output["value"] if candidate_output["ok"] else None,
                "reference_error": ref_output if not ref_output["ok"] else None,
                "candidate_error": candidate_output if not candidate_output["ok"] else None,
                "status": status, "issue": issue, "duration_ms": 0.0, "mutant_killed": False,
                "consistent": candidate_output == invoke(candidate, demo_id, custom["args"]),
            })
        stats = suite_stats(rows)
        session_id = hashlib.sha256(f"{project_id}:{time.time_ns()}".encode()).hexdigest()[:20]
        result = {
            "session_id": session_id, "project_id": project_id, "demo_id": demo_id,
            "selected_case_count": count, "seed": seed, "results": rows, "metrics": stats,
            "execution_limited": len(rows) < count,
            "history_prioritized": any(tag.startswith("history-priority-") for row in rows for tag in row["tags"]),
            "generated_at": utc_now(), "demonstration": demo_mode,
        }
        db.execute("INSERT INTO sessions VALUES(?,?,?,?,?,?,?)", (
            session_id, project_id, demo_id, seed, count, json.dumps(result, separators=(",", ":")), result["generated_at"],
        ))
        categories = sorted({row["issue"]["category"] for row in rows if row["issue"]})
        db.execute("INSERT INTO versions(project_id,session_id,demo_id,code,reference_code,pass_rate,error_categories,created_at,demo_mode) VALUES(?,?,?,?,?,?,?,?,?)", (
            project_id, session_id, demo_id, candidate, reference, stats["pass_rate"], json.dumps(categories), result["generated_at"], int(demo_mode),
        ))
        if stats["failed"] == 0:
            db.execute(
                "UPDATE error_dna SET user_correction=?,verification_json=? WHERE project_id=? AND demo_mode=? AND verification_json IS NULL",
                (candidate, json.dumps({"verified": True, "session_id": session_id, "pass_rate": stats["pass_rate"], "timestamp": result["generated_at"]}), project_id, int(demo_mode)),
            )
        db.commit()
        return result


def state_data(project_id: str = "default") -> dict[str, Any]:
    with connect_db() as db:
        ensure_project(db, project_id)
        projects = [dict(row) for row in db.execute("SELECT id,name,created_at FROM projects ORDER BY created_at DESC")]
        dna = [dict(row) for row in db.execute("SELECT fingerprint,project_id,category,count,source,trigger_json,suggestion,user_correction,verification_json,first_seen,last_seen,recurrence_json,demo_mode FROM error_dna WHERE project_id=? ORDER BY count DESC,last_seen DESC", (project_id,))]
        for entry in dna:
            for key in ("trigger_json", "verification_json", "recurrence_json"):
                entry[key.removesuffix("_json")] = json.loads(entry.pop(key)) if entry[key] else None
        versions = [dict(row) for row in db.execute("SELECT id,project_id,session_id,demo_id,code,pass_rate,error_categories,created_at,demo_mode FROM versions WHERE project_id=? ORDER BY id DESC LIMIT 100", (project_id,))]
        for version in versions:
            version["error_categories"] = json.loads(version["error_categories"])
        sessions = []
        for row in db.execute("SELECT id,project_id,demo_id,seed,case_count,created_at,result_json FROM sessions WHERE project_id=? ORDER BY created_at DESC LIMIT 50", (project_id,)):
            session = dict(row)
            session["demo_mode"] = json.loads(session.pop("result_json")).get("demonstration", False)
            sessions.append(session)
        pro = db.execute("SELECT value FROM settings WHERE key='pro_unlocked'").fetchone()["value"] == "true"
        cross_project = [dict(row) for row in db.execute("SELECT category,COUNT(*) AS fingerprints,SUM(count) AS occurrences,COUNT(DISTINCT project_id) AS projects FROM error_dna WHERE demo_mode=0 GROUP BY category ORDER BY occurrences DESC")]
    return {"projects": projects, "dna": dna, "versions": versions, "sessions": sessions, "pro_unlocked": pro,
            "cross_project_dna": cross_project if pro else []}


def analyze_submission(payload: dict[str, Any]) -> dict[str, Any]:
    demo_id = payload.get("demo_id")
    source = payload.get("candidate", "")
    if demo_id not in DEMOS or not isinstance(source, str):
        raise ValueError("Select a supported template and provide source text.")
    if len(source) > MAX_SOURCE:
        raise ValueError(f"Code must be no longer than {MAX_SOURCE} characters.")
    with connect_db() as db:
        history = db.execute(
            "SELECT category,count,source,suggestion FROM error_dna WHERE project_id=? AND demo_mode=0 ORDER BY count DESC LIMIT 50",
            (str(payload.get("project_id", "default"))[:80],),
        ).fetchall()
    warnings = []
    patterns = {
        "binary-search": (("left < right", "Off-by-one / boundary error", "Known binary-search boundary pattern: left < right can skip the final candidate."),
                          ("right = len(nums)", "Off-by-one / boundary error", "Check whether your inclusive/exclusive right bound is consistent.")),
        "max-subarray": (("best = 0", "Incorrect initialisation", "Zero initialization can fail on an all-negative input."),
                         ("current = 0", "Incorrect initialisation", "A zero running sum may lose the best non-empty negative segment.")),
        "duplicates": (("nums[i - 1]", "Incorrect algorithmic assumption", "Adjacent-only comparison misses non-adjacent duplicates in unsorted input."),),
        "kth-smallest": (("return nums[k]", "Incorrect algorithmic assumption", "Direct indexing assumes input is already sorted; the contract does not guarantee that."),),
        "count-positive": (("len(nums) - 1", "Off-by-one error", "Stopping at len(nums) - 1 excludes the last element."),
                           ("range(len(nums)-1)", "Off-by-one error", "Stopping at len(nums) - 1 excludes the last element.")),
    }
    compact = source.lower().replace(" ", "")
    for needle, category, explanation in patterns[demo_id]:
        if needle.lower().replace(" ", "") in compact:
            warnings.append({"category": category, "evidence": needle, "explanation": explanation, "basis": "static pattern; suspicion only"})
    for issue in history:
        if issue["category"] in source and issue["source"] != source:
            warnings.append({"category": issue["category"], "evidence": f"Recorded {issue['count']} time(s) in this project", "explanation": issue["suggestion"], "basis": "local error history"})
    return {"warnings": warnings, "historical_records": len(history), "message": "Static, rule-based hints only; unsupported algorithms are not inferred."}


class Handler(BaseHTTPRequestHandler):
    server_version = "CodeGuardLocal/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write("[CodeGuard] " + fmt % args + "\n")

    def send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def authorized(self) -> bool:
        username = os.environ.get("CODEGUARD_USERNAME", "")
        password = os.environ.get("CODEGUARD_PASSWORD", "")
        if not username and not password:
            return True
        header = self.headers.get("Authorization", "")
        scheme, separator, encoded = header.partition(" ")
        if not separator or scheme.lower() != "basic":
            return False
        try:
            credentials = base64.b64decode(encoded, validate=True).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return False
        supplied_username, delimiter, supplied_password = credentials.partition(":")
        return bool(
            delimiter
            and hmac.compare_digest(supplied_username, username)
            and hmac.compare_digest(supplied_password, password)
        )

    def require_auth(self) -> bool:
        if self.authorized():
            return True
        body = b"Authentication required."
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="CodeGuard", charset="UTF-8"')
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)
        return False

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length < 0 or length > MAX_BODY:
            raise ValueError("Request body exceeds the 2 MB limit.")
        body = self.rfile.read(length)
        try:
            parsed = json.loads(body or b"{}")
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("Request must contain valid JSON.") from exc
        if not isinstance(parsed, dict):
            raise ValueError("Request JSON must be an object.")
        return parsed

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/health" and not self.require_auth():
            return
        if parsed.path == "/api/health":
            self.send_json(200, {
                "ok": True, "offline": True, "product": "CodeGuard",
                "execution": "restricted-python-ast-interpreter",
                "native_execution": False, "network_access_from_candidate": False,
                "supported_templates": list(DEMOS), "per_call_step_limit": STEP_LIMIT,
                "suite_time_limit_seconds": CASE_LIMIT_SECONDS,
            })
        elif parsed.path == "/api/demos":
            self.send_json(200, [{"id": key, **{k: value for k, value in demo.items() if k != "signature"}} for key, demo in DEMOS.items()])
        elif parsed.path == "/api/state":
            query = urllib.parse.parse_qs(parsed.query)
            self.send_json(200, state_data(query.get("project_id", ["default"])[0]))
        elif parsed.path.startswith("/api/session/"):
            session_id = parsed.path.rsplit("/", 1)[-1]
            with connect_db() as db:
                row = db.execute("SELECT result_json FROM sessions WHERE id=?", (session_id,)).fetchone()
            if row:
                self.send_json(200, json.loads(row["result_json"]))
            else:
                self.send_json(404, {"error": "Validation session not found."})
        elif parsed.path == "/":
            self.serve_file(ROOT / "index.html", "text/html; charset=utf-8")
        elif parsed.path in ("/app.js", "/styles.css"):
            name = parsed.path[1:]
            content_type = "text/javascript; charset=utf-8" if name.endswith(".js") else "text/css; charset=utf-8"
            self.serve_file(ROOT / name, content_type)
        else:
            self.send_json(404, {"error": "Not found."})

    def serve_file(self, path: Path, content_type: str) -> None:
        if not path.is_file() or path.parent != ROOT:
            self.send_json(404, {"error": "Application asset not found."})
            return
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        try:
            if not self.require_auth():
                return
            origin = self.headers.get("Origin")
            if origin:
                parsed_origin = urllib.parse.urlparse(origin)
                request_host = self.headers.get("Host", "").lower()
                if (parsed_origin.scheme not in ("http", "https")
                        or parsed_origin.netloc.lower() != request_host
                        or parsed_origin.path not in ("", "/")
                        or parsed_origin.username is not None
                        or parsed_origin.password is not None):
                    self.send_json(403, {"error": "Cross-origin requests are not allowed."})
                    return
            data = self.read_json()
            path = urllib.parse.urlparse(self.path).path
            if path == "/api/validate":
                self.send_json(200, run_validation(data))
            elif path == "/api/minimize":
                self.send_json(200, minimize_case(data))
            elif path == "/api/checkout":
                with connect_db() as db:
                    db.execute("UPDATE settings SET value='true' WHERE key='pro_unlocked'")
                    db.commit()
                self.send_json(200, {"ok": True, "demo_entitlement": True, "message": "Demo Pro entitlement enabled locally. No payment was collected."})
            elif path == "/api/analyze":
                self.send_json(200, analyze_submission(data))
            elif path == "/api/correction":
                self.send_json(200, record_correction(data))
            elif path == "/api/backup":
                self.send_json(200, backup_data())
            elif path == "/api/restore":
                self.send_json(200, restore_data(data))
            elif path == "/api/project/delete":
                with connect_db() as db:
                    db.execute("DELETE FROM projects WHERE id=?", (data.get("project_id"),))
                    db.commit()
                self.send_json(200, {"ok": True})
            elif path == "/api/history/clear":
                with connect_db() as db:
                    db.execute("DELETE FROM error_dna")
                    db.commit()
                self.send_json(200, {"ok": True})
            elif path == "/api/export":
                self.send_json(200, export_report(data))
            elif path == "/api/compare":
                self.send_json(200, compare_version(data))
            else:
                self.send_json(404, {"error": "Not found."})
        except (ValueError, KeyError, TypeError) as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception as exc:
            sys.stderr.write("[CodeGuard] request failed: " + repr(exc) + "\n")
            self.send_json(500, {"error": "The local operation failed. See the server terminal for details."})


def minimize_case(payload: dict[str, Any]) -> dict[str, Any]:
    demo_id = payload.get("demo_id")
    if demo_id not in DEMOS:
        raise ValueError("Unknown problem template.")
    args = payload.get("args")
    if not isinstance(args, list) or not args or not isinstance(args[0], list):
        raise ValueError("Counterexample args must begin with a list.")
    reference = payload.get("reference", DEMOS[demo_id]["reference"])
    candidate = payload.get("candidate", DEMOS[demo_id]["candidate"])
    current = [list(args[0])] + args[1:]
    attempts = 0
    changed = True
    def still_fails(candidate_args: list[Any]) -> bool:
        try:
            validate_args(demo_id, candidate_args)
            expected = oracle(demo_id, candidate_args)
        except (IndexError, ValueError):
            return False
        ref_out = invoke(reference, demo_id, candidate_args)
        cand_out = invoke(candidate, demo_id, candidate_args)
        return ref_out["ok"] and output_matches(demo_id, candidate_args, ref_out["value"], expected) and (not cand_out["ok"] or not output_matches(demo_id, candidate_args, cand_out["value"], expected))
    while changed and len(current[0]) > 1 and attempts < 50:
        changed = False
        for index in range(len(current[0])):
            trial = current.copy()
            trial[0] = current[0][:index] + current[0][index + 1:]
            attempts += 1
            if still_fails(trial):
                current = trial
                changed = True
                break
            if attempts >= 50:
                break
    return {"args": current, "attempts": attempts, "minimized": len(current[0]) < len(args[0])}


def record_correction(payload: dict[str, Any]) -> dict[str, Any]:
    fingerprint = payload.get("fingerprint")
    source = payload.get("source")
    if not isinstance(source, str) or len(source) > MAX_SOURCE:
        raise ValueError("Correction source is invalid or too large.")
    with connect_db() as db:
        row = db.execute("SELECT * FROM error_dna WHERE fingerprint=?", (fingerprint,)).fetchone()
        if not row:
            raise ValueError("Mistake record not found.")
        db.execute("UPDATE error_dna SET user_correction=?,verification_json=? WHERE fingerprint=?", (source, json.dumps(payload.get("verification", {})), fingerprint))
        db.commit()
    return {"ok": True}


def backup_data() -> dict[str, Any]:
    with connect_db() as db:
        return {
            "format": "codeguard-backup-v1",
            "projects": [dict(row) for row in db.execute("SELECT * FROM projects")],
            "sessions": [dict(row) for row in db.execute("SELECT * FROM sessions")],
            "error_dna": [dict(row) for row in db.execute("SELECT * FROM error_dna")],
            "versions": [dict(row) for row in db.execute("SELECT * FROM versions")],
            "settings": [dict(row) for row in db.execute("SELECT * FROM settings")],
        }


def restore_data(data: dict[str, Any]) -> dict[str, Any]:
    if data.get("format") != "codeguard-backup-v1":
        raise ValueError("Unsupported backup file format.")
    allowed = {"projects": 1000, "sessions": 10000, "error_dna": 10000, "versions": 10000, "settings": 20}
    for table, maximum in allowed.items():
        if not isinstance(data.get(table), list) or len(data[table]) > maximum:
            raise ValueError(f"Backup {table} table is invalid or too large.")
    with connect_db() as db:
        for project in data["projects"]:
            db.execute("INSERT OR IGNORE INTO projects(id,name,created_at) VALUES(?,?,?)", (str(project["id"])[:80], str(project["name"])[:100], project["created_at"]))
        for session in data["sessions"]:
            db.execute("INSERT OR IGNORE INTO sessions VALUES(?,?,?,?,?,?,?)", tuple(session[key] for key in ("id", "project_id", "demo_id", "seed", "case_count", "result_json", "created_at")))
        for issue in data["error_dna"]:
            db.execute(
                """INSERT OR IGNORE INTO error_dna
                   (fingerprint,project_id,category,count,source,trigger_json,suggestion,user_correction,
                    verification_json,first_seen,last_seen,recurrence_json,demo_mode)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                tuple(issue.get(key, 0 if key == "demo_mode" else None) for key in (
                    "fingerprint", "project_id", "category", "count", "source", "trigger_json", "suggestion",
                    "user_correction", "verification_json", "first_seen", "last_seen", "recurrence_json", "demo_mode"
                )),
            )
        for version in data["versions"]:
            db.execute(
                """INSERT OR IGNORE INTO versions
                   (id,project_id,session_id,demo_id,code,reference_code,pass_rate,error_categories,created_at,demo_mode)
                   VALUES(?,?,?,?,?,?,?,?,?,?)""",
                tuple(version.get(key, 0 if key == "demo_mode" else "" if key == "reference_code" else None) for key in (
                    "id", "project_id", "session_id", "demo_id", "code", "reference_code",
                    "pass_rate", "error_categories", "created_at", "demo_mode"
                )),
            )
        for setting in data["settings"]:
            if setting["key"] == "pro_unlocked":
                db.execute("UPDATE settings SET value=? WHERE key=?", (setting["value"], setting["key"]))
        db.commit()
    return {"ok": True, "message": "Backup merged into this local database."}


def export_report(payload: dict[str, Any]) -> dict[str, Any]:
    session_id = payload.get("session_id")
    with connect_db() as db:
        row = db.execute("SELECT result_json FROM sessions WHERE id=?", (session_id,)).fetchone()
    if not row:
        raise ValueError("Run a validation before exporting a report.")
    return {"ok": True, "report": json.loads(row["result_json"])}


def compare_version(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        version_id = int(payload.get("version_id"))
    except (TypeError, ValueError) as exc:
        raise ValueError("Select a saved version to compare.") from exc
    project_id = str(payload.get("project_id", "default"))[:80]
    current_code = payload.get("candidate")
    if not isinstance(current_code, str) or len(current_code) > MAX_SOURCE:
        raise ValueError("Current candidate source is invalid or too large.")
    with connect_db() as db:
        version = db.execute(
            """SELECT v.*,s.result_json FROM versions v JOIN sessions s ON s.id=v.session_id
               WHERE v.id=? AND v.project_id=?""", (version_id, project_id)
        ).fetchone()
    if not version:
        raise ValueError("Saved version or its original test suite was not found in this project.")
    saved_suite = json.loads(version["result_json"])
    demo_id = version["demo_id"]
    comparison = []
    old_passes = new_passes = regressions = improvements = 0
    started = time.perf_counter()
    for row in saved_suite["results"]:
        args = row["args"]
        expected = oracle(demo_id, args)
        old = invoke(version["code"], demo_id, args)
        new = invoke(current_code, demo_id, args)
        old_pass = old["ok"] and output_matches(demo_id, args, old["value"], expected)
        new_pass = new["ok"] and output_matches(demo_id, args, new["value"], expected)
        old_passes += int(old_pass)
        new_passes += int(new_pass)
        regressions += int(old_pass and not new_pass)
        improvements += int(not old_pass and new_pass)
        if old_pass != new_pass:
            comparison.append({"id": row["id"], "args": args, "expected": expected,
                               "saved": old["value"] if old["ok"] else old["error"],
                               "current": new["value"] if new["ok"] else new["error"],
                               "status": "Improved" if new_pass else "Regression"})
    total = len(saved_suite["results"])
    return {
        "version_id": version_id, "demo_id": demo_id, "total": total,
        "saved_pass_rate": round(old_passes / total * 100, 1) if total else 0,
        "current_pass_rate": round(new_passes / total * 100, 1) if total else 0,
        "regressions": regressions, "improvements": improvements,
        "changed_cases": comparison[:100], "changed_case_count": len(comparison),
        "execution_time_ms": round((time.perf_counter() - started) * 1000, 2),
        "suite_reused": True, "message": "Both versions were rerun against the exact saved inputs and independent template oracle.",
    }


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    username = os.environ.get("CODEGUARD_USERNAME", "")
    password = os.environ.get("CODEGUARD_PASSWORD", "")
    if bool(username) != bool(password):
        raise SystemExit("Set both CODEGUARD_USERNAME and CODEGUARD_PASSWORD, or leave both empty.")
    init_db()
    port = int(os.environ.get("PORT", os.environ.get("CODEGUARD_PORT", "8765")))
    host = os.environ.get("CODEGUARD_HOST", "127.0.0.1")
    server = LocalServer((host, port), Handler)
    if host in ("127.0.0.1", "localhost"):
        print(f"CodeGuard is running at http://127.0.0.1:{port} (offline, local only).")
    else:
        print(f"CodeGuard is listening on {host}:{port}. Configure HTTPS at the hosting proxy.")
    print("Candidate source is interpreted from an allowlisted AST; it is never run as native Python.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping CodeGuard.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
