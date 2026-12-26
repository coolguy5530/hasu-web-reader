// UnityChan SpringBone 1.1, github.com/unity3d-jp/UnityChanSpringBone at 9415071549aee47c094657d9ef5af239b96c201f
// (release/1.1). MIT License, Copyright (c) 2018 Unity Technologies ApS: see ../../LICENSE.md (THIRD_PARTY_NOTICES.md).
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace Unity.Animations.SpringBones
{
    public class StringUtil
    {
        // OS-style glob matching
        public static bool GlobMatch(string stringToCheck, string pattern)
        {
            // http://stackoverflow.com/a/4146349
            return new Regex(
                "^" + Regex.Escape(pattern).Replace(@"\*", ".*").Replace(@"\?", ".") + "$",
                RegexOptions.IgnoreCase | RegexOptions.Singleline
            ).IsMatch(stringToCheck);
        }

        // Find first glob match in a list; returns null if no match
        public static string GlobFind(IEnumerable<string> stringsToCheck, string pattern)
        {
            foreach (var stringToCheck in stringsToCheck)
            {
                if (GlobMatch(stringToCheck, pattern))
                {
                    return stringToCheck;
                }
            }
            return null;
        }

        // Find all glob matches in a list
        public static List<string> GlobFindAll(IEnumerable<string> stringsToCheck, string pattern)
        {
            var matchedStrings = new List<string>();
            foreach (var stringToCheck in stringsToCheck)
            {
                if (GlobMatch(stringToCheck, pattern))
                {
                    matchedStrings.Add(stringToCheck);
                }
            }
            return matchedStrings;
        }
    }
}