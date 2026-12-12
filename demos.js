"use strict";

window.CodeCorrectorDemos = {
  max: {
    id: "max",
    name: "Maximum element",
    functionName: "findMax",
    description: "Incorrect zero initialization breaks negative-only arrays.",
    original: "function findMax(array) {\n  if (array.length === 0) return null;\n  let max = array[0];\n  for (let i = 1; i < array.length; i++) {\n    if (array[i] > max) max = array[i];\n  }\n  return max;\n}",
    modified: "function findMax(array) {\n  if (array.length === 0) return null;\n  let max = 0;\n  for (let i = 0; i < array.length; i++) {\n    if (array[i] > max) max = array[i];\n  }\n  return max;\n}",
    fix: "function findMax(array) {\n  if (array.length === 0) return null;\n  let max = array[0];\n  for (let i = 1; i < array.length; i++) {\n    if (array[i] > max) max = array[i];\n  }\n  return max;\n}",
    tests: [
      { array: [4, 9, 2] }, { array: [-8, -3, -11] }, { array: [0] },
      { array: [7] }, { array: [] }, { array: [-2, 0, 12] }, { array: [1e9, -1e9] }
    ]
  },
  binary: {
    id: "binary",
    name: "Binary search",
    functionName: "binarySearch",
    description: "An exclusive right boundary skips the final candidate.",
    original: "function binarySearch(array, target) {\n  let left = 0;\n  let right = array.length - 1;\n  while (left <= right) {\n    const mid = Math.floor((left + right) / 2);\n    if (array[mid] === target) return mid;\n    if (array[mid] < target) left = mid + 1;\n    else right = mid - 1;\n  }\n  return -1;\n}",
    modified: "function binarySearch(array, target) {\n  let left = 0;\n  let right = array.length - 1;\n  while (left < right) {\n    const mid = Math.floor((left + right) / 2);\n    if (array[mid] === target) return mid;\n    if (array[mid] < target) left = mid + 1;\n    else right = mid - 1;\n  }\n  return -1;\n}",
    fix: "function binarySearch(array, target) {\n  let left = 0;\n  let right = array.length - 1;\n  while (left <= right) {\n    const mid = Math.floor((left + right) / 2);\n    if (array[mid] === target) return mid;\n    if (array[mid] < target) left = mid + 1;\n    else right = mid - 1;\n  }\n  return -1;\n}",
    tests: [
      { array: [], target: 3 }, { array: [1], target: 1 }, { array: [1], target: 2 },
      { array: [1, 3, 5, 7, 9], target: 9 }, { array: [1, 3, 5, 7, 9], target: 1 },
      { array: [-8, -3, 0, 4], target: 0 }, { array: [2, 4, 6, 8], target: 5 }
    ]
  },
  dedupe: {
    id: "dedupe",
    name: "Remove duplicates",
    functionName: "removeDuplicates",
    description: "Comparing only adjacent values misses duplicates in unsorted input.",
    original: "function removeDuplicates(array) {\n  return [...new Set(array)];\n}",
    modified: "function removeDuplicates(array) {\n  if (array.length === 0) return [];\n  const result = [array[0]];\n  for (let i = 1; i < array.length; i++) {\n    if (array[i] !== array[i - 1]) result.push(array[i]);\n  }\n  return result;\n}",
    fix: "function removeDuplicates(array) {\n  return [...new Set(array)];\n}",
    tests: [
      { array: [] }, { array: [5] }, { array: [1, 1, 2, 2] },
      { array: [3, 1, 3, 2, 1] }, { array: [-2, -2, 0, 4, 0] },
      { array: [1, 2, 3] }, { array: [0, 0, 0] }
    ]
  }
};
